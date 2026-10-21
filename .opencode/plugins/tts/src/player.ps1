using namespace System.Text

# Persistent TTS worker. Commands and events are JSON lines over stdin/stdout.
$ErrorActionPreference = 'Stop'
$utf8 = [UTF8Encoding]::new($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8
$out = [Console]::Out

function Emit($payload) {
    $out.WriteLine(($payload | ConvertTo-Json -Compress -Depth 5))
    $out.Flush()
}

Add-Type -AssemblyName System.Speech
$synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()
Add-Type -AssemblyName PresentationCore
$media = [System.Windows.Media.MediaPlayer]::new()
$currentId = $null
$mediaId = $null

# One entry per enabled voice: a duplicated name would make an exact match ambiguous.
function Get-EnabledVoices {
    $synth.GetInstalledVoices() |
        Where-Object { $_.Enabled } |
        Sort-Object { $_.VoiceInfo.Name } -Unique
}

function Reset-Speech {
    $synth.SpeakAsyncCancelAll()
    # CancelAll leaves a paused synthesizer paused; later SpeakAsync calls stay silent.
    if ($synth.State -eq [System.Speech.Synthesis.SynthesizerState]::Paused) { $synth.Resume() }
}

$stream = [Console]::OpenStandardInput()
$reader = [IO.StreamReader]::new($stream, $utf8, $false, 4096, $false)
$pending = $reader.ReadLineAsync()

while ($true) {
    if ($pending.IsCompleted) {
        $line = $pending.GetAwaiter().GetResult()
        $pending = $null
        if ($null -eq $line) { break }
        if ($line.Trim()) {
            $id = $null
            try {
                $order = $line | ConvertFrom-Json
                $id = $order.id
                switch ([string]$order.type) {
                    'voices' {
                        $details = @(Get-EnabledVoices |
                            ForEach-Object { [pscustomobject]@{ name = $_.VoiceInfo.Name; culture = $_.VoiceInfo.Culture.Name } })
                        $names = @($details | ForEach-Object { $_.name })
                        Emit ([ordered]@{ type = 'voices'; id = $id; voices = $names; details = $details })
                    }
                    'speak' {
                        $text = [string]$order.text
                        if ([string]::IsNullOrWhiteSpace($text)) { throw 'El texto está vacío.' }

                        if ($null -ne $mediaId) {
                            $media.Stop()
                            $media.Close()
                            $mediaId = $null
                        }

                        # Exact name wins; a unique substring is a convenience, several matches are an error.
                        $voices = @(Get-EnabledVoices)
                        $voice = $null
                        $pattern = [string]$order.voice
                        $language = [string]$order.language
                        if ($pattern -ne '') {
                            $voice = $voices |
                                Where-Object { $_.VoiceInfo.Name -ieq $pattern } |
                                Select-Object -First 1
                            if ($null -eq $voice) {
                                $candidates = @($voices |
                                    Where-Object { $_.VoiceInfo.Name.IndexOf($pattern, [StringComparison]::OrdinalIgnoreCase) -ge 0 })
                                if ($candidates.Count -eq 1) {
                                    $voice = $candidates[0]
                                } elseif ($candidates.Count -gt 1) {
                                    $names = ($candidates | Select-Object -First 8 | ForEach-Object { $_.VoiceInfo.Name }) -join ', '
                                    if ($candidates.Count -gt 8) { $names = "$names, ..." }
                                    throw "Voz ambigua '$pattern'. Candidatas: $names"
                                } else {
                                    throw "No se encontró una voz que contenga '$pattern'."
                                }
                            }
                        } elseif ($language -ne '') {
                            $language = $language.ToLowerInvariant().Split('-')[0]
                            $voice = $voices |
                                Where-Object {
                                    $_.VoiceInfo.Culture.TwoLetterISOLanguageName -ieq $language -or
                                    $_.VoiceInfo.Culture.Name.StartsWith("$language-", [StringComparison]::OrdinalIgnoreCase)
                                } |
                                Select-Object -First 1
                            if ($null -eq $voice) {
                                $available = ($voices | ForEach-Object { $_.VoiceInfo.Culture.Name } | Sort-Object -Unique) -join ', '
                                throw "No hay voz para el idioma '$language'. Idiomas disponibles: $available"
                            }
                        }
                        if ($null -ne $voice) { $synth.SelectVoice($voice.VoiceInfo.Name) }

                        $rate = [int]$order.rate
                        if ($rate -lt -10) { $rate = -10 } elseif ($rate -gt 10) { $rate = 10 }
                        $synth.Rate = $rate

                        Reset-Speech
                        if ($order.mute) { $synth.SetOutputToNull() } else { $synth.SetOutputToDefaultAudioDevice() }
                        $synth.SpeakAsync($text) | Out-Null
                        $currentId = $id
                        Emit ([ordered]@{ type = 'started'; id = $id })
                    }
                    'play' {
                        $file = [string]$order.file
                        if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "No se encontró el archivo '$file'." }
                        $rate = [double]$order.rate
                        if ($rate -le 0) { throw 'La velocidad debe ser mayor que cero.' }
                        if ($rate -gt 4) { $rate = 4 }

                        Reset-Speech
                        $currentId = $null
                        if ($null -ne $mediaId) {
                            $media.Stop()
                            $media.Close()
                            $mediaId = $null
                        }

                        $media.Open([Uri]::new($file))
                        $media.Play()
                        # WPF starts from a false position if SpeedRatio is set before playback advances.
                        $watch = [Diagnostics.Stopwatch]::StartNew()
                        while ($media.Position.TotalMilliseconds -le 0 -and $watch.ElapsedMilliseconds -lt 1000) {
                            Start-Sleep -Milliseconds 10
                        }
                        Start-Sleep -Milliseconds 50
                        # A corrupt file or a missing codec leaves Position at 0 with no duration.
                        if ($media.Position.TotalMilliseconds -le 0 -and -not $media.NaturalDuration.HasTimeSpan) {
                            $media.Close()
                            $mediaId = $null
                            throw 'No se pudo reproducir el audio (archivo inválido o códec ausente).'
                        }
                        # SpeedRatio changes speed, not pitch: at 1.5x Google raises the tone (known limit).
                        $media.SpeedRatio = $rate
                        $mediaId = $id
                        Emit ([ordered]@{ type = 'started'; id = $id })
                    }
                    'pause' {
                        if ($synth.State -eq [System.Speech.Synthesis.SynthesizerState]::Speaking) { $synth.Pause() }
                        if ($null -ne $mediaId) { $media.Pause() }
                    }
                    'resume' {
                        if ($synth.State -eq [System.Speech.Synthesis.SynthesizerState]::Paused) { $synth.Resume() }
                        if ($null -ne $mediaId) { $media.Play() }
                    }
                    'stop' {
                        Reset-Speech
                        $currentId = $null
                        if ($null -ne $mediaId) {
                            $media.Stop()
                            $media.Close()
                            $mediaId = $null
                        }
                    }
                    default { throw "Orden desconocida: $($order.type)" }
                }
            } catch {
                Emit ([ordered]@{ type = 'error'; id = $id; message = $_.Exception.Message })
            }
        }
        $pending = $reader.ReadLineAsync()
        continue
    }

    if ($null -ne $currentId -and $synth.State -eq [System.Speech.Synthesis.SynthesizerState]::Ready) {
        Emit ([ordered]@{ type = 'ended'; id = $currentId })
        $currentId = $null
    }

    if ($null -ne $mediaId) {
        $duration = $media.NaturalDuration
        if ($duration.HasTimeSpan -and ($duration.TimeSpan - $media.Position).TotalMilliseconds -le 50) {
            $endedId = $mediaId
            $media.Stop()
            $media.Close()
            $mediaId = $null
            Emit ([ordered]@{ type = 'ended'; id = $endedId })
        }
    }

    Start-Sleep -Milliseconds 50
}

try { $synth.SpeakAsyncCancelAll() } catch {}
$synth.Dispose()
$media.Close()
$reader.Dispose()

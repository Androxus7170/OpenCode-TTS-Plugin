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
$preloadMedia = $null
$preloadFile = $null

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
                        if ($null -ne $preloadMedia) {
                            $preloadMedia.Close()
                            $preloadMedia = $null
                        }
                        $preloadFile = $null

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
                    'preload' {
                        $file = [string]$order.file
                        if ($file -ne '') {
                            # Un preload solo calienta el archivo: Open() falla en asíncrono, así que un
                            # preload roto se ve como falta de duración y play vuelve a abrir el archivo.
                            try {
                                if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
                                    if ($null -ne $preloadMedia) {
                                        $preloadMedia.Close()
                                        $preloadMedia = $null
                                    }
                                    $preloadFile = $null
                                } else {
                                    if ($null -eq $preloadMedia) { $preloadMedia = [System.Windows.Media.MediaPlayer]::new() }
                                    $preloadMedia.Close()
                                    $preloadMedia.SpeedRatio = 1
                                    $preloadMedia.Open([Uri]::new($file))
                                    $preloadFile = $file
                                }
                            } catch {
                                if ($null -ne $preloadMedia) {
                                    try { $preloadMedia.Close() } catch {}
                                    $preloadMedia = $null
                                }
                                $preloadFile = $null
                            }
                        }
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

                        $usePreload = $null -ne $preloadMedia -and $preloadFile -ieq $file
                        if ($usePreload) {
                            $spare = $media
                            $media = $preloadMedia
                            $preloadMedia = $spare
                            $preloadFile = $null
                        } else {
                            if ($null -ne $preloadMedia) {
                                $preloadMedia.Close()
                                $preloadMedia = $null
                            }
                            $preloadFile = $null
                        }

                        try {
                            if (-not $usePreload) {
                                # A rate set after Play cuts the first words of every fragment.
                                $media.SpeedRatio = 1
                                $media.Open([Uri]::new($file))
                            }
                            # Open() falla en asíncrono: un preload muerto aún no tiene duración. Se descarta y se abre como un play normal.
                            if ($usePreload -and -not $media.NaturalDuration.HasTimeSpan) {
                                try { $media.Close() } catch {}
                                try {
                                    $media.SpeedRatio = 1
                                    $media.Open([Uri]::new($file))
                                } catch {}
                            }
                            $watch = [Diagnostics.Stopwatch]::StartNew()
                            while (-not $media.NaturalDuration.HasTimeSpan -and $watch.ElapsedMilliseconds -lt 2000) {
                                Start-Sleep -Milliseconds 10
                            }
                            # A corrupt file or a missing codec leaves the media without a duration.
                            if (-not $media.NaturalDuration.HasTimeSpan) {
                                throw 'No se pudo reproducir el audio (archivo inválido o códec ausente).'
                            }
                            $short = $media.NaturalDuration.TimeSpan.TotalSeconds -lt 2
                            # Short fragments play at 1x: the rate correction can finish before the seek.
                            if ([Math]::Abs($rate - 1) -le 0.001 -or $short) {
                                $media.Play()
                            } else {
                                # WPF starts falsely when the rate is set before Play: mute hides it and the seek restores the real beginning.
                                # Only the rate path waits: the 1x path needs no correction.
                                $media.SpeedRatio = $rate
                                $volume = $media.Volume
                                $media.Volume = 0
                                try {
                                    $media.Play()
                                    Start-Sleep -Milliseconds 100
                                    try { $media.Position = [TimeSpan]::Zero } catch {}
                                } finally {
                                    $media.Volume = $volume
                                }
                            }
                            # SpeedRatio changes speed, not pitch: at 1.5x Google raises the tone (known limit).
                            $mediaId = $id
                            Emit ([ordered]@{ type = 'started'; id = $id })
                        } catch {
                            try { $media.Stop() } catch {}
                            try { $media.Close() } catch {}
                            $mediaId = $null
                            throw
                        }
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
                        if ($null -ne $preloadMedia) {
                            $preloadMedia.Close()
                            $preloadMedia = $null
                        }
                        $preloadFile = $null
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

    Start-Sleep -Milliseconds 20
}

try { $synth.SpeakAsyncCancelAll() } catch {}
$synth.Dispose()
$media.Close()
if ($null -ne $preloadMedia) { try { $preloadMedia.Close() } catch {} }
$reader.Dispose()

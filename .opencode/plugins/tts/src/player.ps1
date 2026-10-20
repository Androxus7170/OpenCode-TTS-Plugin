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
$currentId = $null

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
                        $names = @($synth.GetInstalledVoices() |
                            Where-Object { $_.Enabled } |
                            ForEach-Object { $_.VoiceInfo.Name } |
                            Sort-Object -Unique)
                        Emit ([ordered]@{ type = 'voices'; id = $id; voices = $names })
                    }
                    'speak' {
                        $text = [string]$order.text
                        if ([string]::IsNullOrWhiteSpace($text)) { throw 'El texto está vacío.' }

                        if ($null -ne $order.voice -and [string]$order.voice -ne '') {
                            $pattern = [string]$order.voice
                            $voice = $synth.GetInstalledVoices() |
                                Where-Object { $_.Enabled -and $_.VoiceInfo.Name.IndexOf($pattern, [StringComparison]::OrdinalIgnoreCase) -ge 0 } |
                                Select-Object -First 1
                            if ($null -eq $voice) { throw "No se encontró una voz que contenga '$pattern'." }
                            $synth.SelectVoice($voice.VoiceInfo.Name)
                        }

                        $rate = [int]$order.rate
                        if ($rate -lt -10) { $rate = -10 } elseif ($rate -gt 10) { $rate = 10 }
                        $synth.Rate = $rate

                        $synth.SpeakAsyncCancelAll()
                        $synth.SpeakAsync($text) | Out-Null
                        $currentId = $id
                        Emit ([ordered]@{ type = 'started'; id = $id })
                    }
                    'pause' {
                        if ($synth.State -eq [System.Speech.Synthesis.SynthesizerState]::Speaking) { $synth.Pause() }
                    }
                    'resume' {
                        if ($synth.State -eq [System.Speech.Synthesis.SynthesizerState]::Paused) { $synth.Resume() }
                    }
                    'stop' {
                        $synth.SpeakAsyncCancelAll()
                        $currentId = $null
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

    Start-Sleep -Milliseconds 50
}

try { $synth.SpeakAsyncCancelAll() } catch {}
$synth.Dispose()
$reader.Dispose()

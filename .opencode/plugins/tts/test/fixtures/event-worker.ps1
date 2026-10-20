# Protocol fixture: acuses immediately, then emits a stale `ended` before the real one.
$ErrorActionPreference = 'Stop'
$utf8 = [System.Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8
$out = [Console]::Out

function Emit($payload) {
    $out.WriteLine(($payload | ConvertTo-Json -Compress -Depth 5))
    $out.Flush()
}

while ($null -ne ($line = [Console]::In.ReadLine())) {
    if (-not $line.Trim()) { continue }
    $order = $line | ConvertFrom-Json
    if ($order.type -ne 'speak' -and $order.type -ne 'play') { continue }
    Emit ([ordered]@{ type = 'started'; id = $order.id })
    Emit ([ordered]@{ type = 'ended'; id = ($order.id + 1000) })
    Start-Sleep -Milliseconds 200
    Emit ([ordered]@{ type = 'ended'; id = $order.id })
}

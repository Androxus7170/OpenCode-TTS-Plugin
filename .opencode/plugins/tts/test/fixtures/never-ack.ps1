# Reads stdin and never writes stdout, so the start acknowledgement never arrives.
while ($null -ne [Console]::In.ReadLine()) {
    Start-Sleep -Milliseconds 20
}

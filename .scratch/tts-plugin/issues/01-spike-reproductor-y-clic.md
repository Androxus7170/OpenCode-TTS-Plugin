# 01: Spike de viabilidad del reproductor y del clic

**What to build:** verificar en esta máquina las cinco incógnitas que sostienen la arquitectura, antes de escribir código de producto: lanzar el proceso PowerShell desde Bun, UTF-8 de ida y vuelta, síntesis offline con pausa/reanudación/stop, reproducción de MP3 sin ventana, y si un elemento de la barra de estado recibe clics. Registrar las decisiones que salgan: `pwsh` o `powershell.exe`, stdin o named pipe, y si el clic es viable.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] Un script descartable lanza el proceso persistente desde Bun y completa un ida y vuelta JSON con acentos y signos españoles (`á`, `ñ`, `¿`) sin corrupción.
- [ ] El motor offline sintetiza, pausa, reanuda y para; el fin de locución se detecta por sondeo en 100 ms o menos.
- [ ] La reproducción de un MP3 se pausa, reanuda y para sin ventana ni dispatcher.
- [ ] Un elemento en la barra de estado recibe `onMouseUp` con el mouse activo (valor por defecto) y no lo recibe con el mouse desactivado.
- [ ] Decisión escrita: binario de PowerShell, mecanismo de control (stdin o named pipe) y confirmación o descarte del clic. Si el clic falla, queda documentado el respaldo por comandos slash.
- [ ] Si el protocolo resulta más caro de lo previsto, se registra el cambio a named pipe con la evidencia, para partir el ticket 03 con información real.

# Spike 01 — Reproductor TTS y clic en la barra de estado

Verificado el 2026-10-20 en esta máquina. Scripts descartables en
`%TEMP%\opencode\tts-spike\`; no forman parte del repo.

## Veredicto

La arquitectura del ADR-0001 es viable, con dos correcciones concretas:

1. **No usar `[Console]::In.ReadLineAsync()`**: bloquea el hilo y el bucle de
   sondeo deja de correr (0 ticks en 1,7 s). Con
   `[Console]::OpenStandardInput()` + `StreamReader.ReadLineAsync()` el bucle
   sigue vivo y las órdenes se atienden en ≤ 45 ms con sondeo cada 50 ms.
2. **No fijar `MediaPlayer.SpeedRatio` antes de `Play()`**: WPF arranca la
   reproducción en una posición falsa (≈ mitad de la duración) y el fin se
   detecta antes de tiempo. Fijarlo después de que `Position` avance (≥ 50 ms)
   funciona: el MP3 de 4,08 s a 1,5× termina en 2,93 s.

El clic en un ítem de slot es viable **por fuente**; la prueba con un clic real
sigue pendiente porque un agente no puede pulsar (ver §4).

## Entorno

| Elemento | Valor |
|---|---|
| SO | Windows (win32) |
| `pwsh` | 7.6.7 (alias de WindowsApps) |
| `powershell.exe` | 5.1.26100.9444 |
| Bun | 1.4.2 |
| Salida de audio | presente; las pruebas sonaron a volumen bajo |
| opencode / `@opencode/plugin` | 2.0.32 |
| OpenTUI (`@opentui/core`) | 0.6.6 |

## 1. Bun lanza PowerShell y habla JSON por línea

Scripts: `echo.ps1`, `probe.ts`. Texto de prueba:
`Mañana, ¿qué tal? áéíóú ñ Ñ ¿¡ ü — 日本語` (38 caracteres). Se comparó el texto
recibido y la lista de puntos de código, no solo el eco.

| Binario | Arranque en frío (3 runs) | Ida/vuelta mediana (50 ciclos) | UTF-8 |
|---|---|---|---|
| `pwsh` | 439,4 / 377,5 / 381,3 ms (mediana 381,3) | 0,46 / 0,43 / 0,38 ms | exacto |
| `powershell.exe` | 431,1 / 335,2 / 363,0 ms (mediana 363,0) | 0,78 / 0,65 / 0,73 ms | exacto |

- Ambos terminan con código 0 y aceptan `-NoProfile -STA -ExecutionPolicy Bypass -File`.
- El ida/vuelta de < 1 ms mide serialización/eco con lectura síncrona; con el
  bucle de sondeo de 50 ms la orden se atiende en ≤ 45 ms. El coste real es el
  arranque en frío (~0,38 s).
- `ReadLineAsync` sobre `Console.In` **no** sirve para el bucle concurrente:
  `async.ps1` produjo 0 ticks y 1,7 s de bloqueo; `async-stream.ps1` produjo
  6–7 ticks con intervalos de 250 ms y atendió órdenes en 1,1–44,7 ms.
  Es el riesgo que apuntaban las notas y obliga a leer el stream, no `Console.In`.
- `Console.OpenStandardInput()` + `StreamReader` funciona igual en 7.6.7 y 5.1.

## 2. System.Speech: voces, pausa, reanudación, cancelación y fin

Scripts: `speech2.ps1`, `speech-poll50.ps1`, `speech51.ps1`.

- `GetInstalledVoices()` devuelve 24 entradas (con duplicados), incluidas
  voces `... Online`. La voz por defecto es **Microsoft Sabina Desktop**
  (es-MX). Se seleccionó **Microsoft Helena** (es-ES) y sintetizó sin errores.
- Texto de 264 caracteres a `Rate = 0`: `Speak` síncrono 25.446,6 ms;
  `SpeakAsync` 25.431,2 ms.
- Fin detectado sondeando `State == Ready`:

| Sondeo | Latencia observada respecto al evento `SpeakCompleted` |
|---|---|
| 5 ms | 2,5 ms |
| 50 ms | 52,1 / 51,1 / 36,1 ms (3 runs) |

  Con 50 ms se cumple el requisito de ≤ 100 ms. El valor de 52,1 ms es el
  sobretiempo normal de `Start-Sleep`, no un fallo.
- Pausa/reanudación: `Pause()` deja `State = Paused` de inmediato; tras 600 ms
  sigue en `Paused`; `Resume()` vuelve a `Speaking`. La locución total pasa de
  25.431,2 a 26.056,8 ms (+625,6 ms), coherente con la pausa de 600 ms.
- Cancelación: `SpeakAsyncCancelAll()` deja `State = Ready` en 0,0 ms (sondeo
  5 ms) y 13,0 ms (sondeo 50 ms). No se pierde el proceso.
- **Trampa descartada:** los handlers `SpeakStarted`/`SpeakCompleted` de
  PowerShell lanzan `PSInvalidOperationException: No hay ningún espacio de
  ejecución disponible para ejecutar scripts en este subproceso` al ejecutarse
  en el hilo de callback bajo `-File`. La solución del producto es sondear
  `State`; el hook en C# solo se usó para medir el fin real.
- Windows PowerShell 5.1 también sintetiza correctamente; voz por defecto
  Sabina Desktop.
- `Rate = 4` con Helena y 248 caracteres: 21.455 ms → 13.889 ms = **1,54×**.
  Las notas dan 1,61×; no se reproduce con esta voz. La tabla rate→velocidad
  parece depender de la voz: ticket 02/03 debe medirla con la voz configurada
  o documentar el margen.

## 3. WPF MediaPlayer: MP3 sin ventana

Scripts: `fetch-mp3.ts`, `media.ps1`, `media-speed.ps1`, `media-end*.ps1`,
`media-pre.ps1`, `media-jump.ps1`, `combined.ps1`.

- MP3 obtenido del endpoint `batchexecute` documentado: HTTP 200; 1.329 ms en
  la descarga usada (489 ms en un intento previo), 43.520 caracteres base64 →
  32.640 bytes, cabecera `ff f3 84 c4`.
  `NaturalDuration` = 4.080 ms, coherente con 24 kHz mono 64 kbps.
- Sin ventana, sin dispatcher y con `-STA`:

| Medición | `pwsh` | `powershell.exe` |
|---|---|---|
| `Open` → `NaturalDuration` | 170,1 ms | 147,4 ms |
| `Play()` → `Position > 0` | 30,3 ms | 46,1 ms |
| `Position` tras 1 s | 1.025,7 ms | 1.034,9 ms |
| Deriva en pausa (800 ms) | 0,0 ms | 0,0 ms |
| Latencia de reanudación | 30,9 ms | 30,9 ms |
| `Stop()` → `Position` | 0,0 ms | 0,0 ms |

- Pausa: `Position` se congela en 1.040,0 ms a los 100, 600 y 900 ms; reanudar
  vuelve a avanzar (1.761,9 ms tras 700 ms). `Stop()` reinicia a 0.
- **SpeedRatio (hallazgo importante):**
  - Fijado antes de `Play()` (antes de `Open`, o tras `Open` y `NaturalDuration`):
    la primera lectura de `Position` es ~2.016 ms, la mitad de los 4.080 ms, y
    el fin se detecta en 1,47 s. Es una posición inicial falsa, no una
    reproducción más rápida.
  - Fijado 6 ms después de `Play()`: no se aplica (1,06× medido en 500 ms).
  - Fijado 50/100/200/300 ms después de `Play()`: sin salto; el MP3 termina en
    2.851/2.853/2.885/2.933 ms frente a 2.772/2.778/2.816/2.848 ms esperados
    (el sobretiempo de ~80 ms es el sondeo y el cierre, no el rate).
  - Regla para el producto: `Play()` primero; esperar a que `Position` avance
    (≥ 50 ms) y entonces fijar `SpeedRatio`. Los primeros ~50 ms suenan a 1×.
  - Solo se verificó 1,5× en esta modalidad; 0,75× y 2,0× quedan pendientes.
- Un mismo proceso `pwsh` sintetizó (4,97 s), reprodujo el MP3 con pausa,
  reanudación y stop, y volvió a sintetizar (5,09 s) quedando en `Ready`.

## 4. Clic en un slot de la barra de estado

No se pulsó nada: la prueba manual queda pendiente. La verificación por fuente
es concluyente sobre el mecanismo:

- **opencode** (`anomalyco/opencode`, `dev` en `9d90d89`, versión 2.0.32):
  - `packages/tui/src/config/index.tsx`: `mouse: input.mouse ?? true`.
  - `packages/tui/src/app.tsx`: pasa `useMouse: config.mouse` al renderer y
    sincroniza `renderer.useMouse = config.data.mouse`.
  - `packages/tui/src/plugin/render.tsx`: cada claim de slot se renderiza con
    `createComponent(claim.render, mergeProps(input))` dentro del árbol del
    slot; no se eliminan props ni handlers.
  - `packages/tui/src/feature-plugins/home/footer.tsx`: el footer integrado
    usa `<box onMouseUp={() => context.keymap.dispatch("mcp.list")}>` dentro de
    un render de slot. Es el precedente directo de un ítem clicable en un slot.
- **OpenTUI** (`anomalyco/opentui`, `v0.6.6` en `212eb27`):
  - `packages/core/src/Renderable.ts`: `onMouseUp?: (event: MouseEvent) => void`;
    `processMouseEvent` invoca el listener del tipo `up` y propaga al padre
    salvo que se detenga.
  - `packages/core/src/renderer.ts`: `useMouse?: boolean` documenta
    «Defaults to true» y se resuelve con `config.useMouse ?? true`;
    `processSingleMouseEvent` hace `hitTest(x, y)` y despacha al renderable
    con `sendMouseEvent`, que llama a `target.processMouseEvent(event)`.
  - `packages/tui/test/component/session-tabs-mouse.test.tsx` ya usa
    `mockMouse.click(...)` para probar controles con ratón en la TUI.

Conclusión: `onMouseUp` sobre un `<box>`/`<text>` devuelto por un slot es un
mecanismo real y ya usado por código integrado. Sigue siendo un prop de
OpenTUI, no una API documentada del SDK de plugins, así que el clic no se eleva
a garantía hasta la prueba manual. Los comandos slash siguen siendo el respaldo.

**Prueba manual pendiente (cuando exista el plugin final):**

1. Abrir opencode en una sesión, generar un informe y esperar a que termine.
2. Pulsar `▶` en la barra de estado del prompt: debe sonar y cambiar a `⏸`.
3. Pulsar `⏸`: debe pausar; pulsar `▶`: debe reanudar.
4. Pulsar `■`: debe parar y volver a `▶`.
5. Repetir con `mouse` desactivado en la configuración de la TUI: los clics no
   deben hacer nada y `/tts-play`, `/tts-pause`, `/tts-stop` deben seguir
   funcionando.
6. Opcional antes del plugin final: copiar un `tui.tsx` de prueba a
   `<config>/plugins/tts-click-probe/` (entrypoint en la raíz del directorio),
   reiniciar opencode y comprobar que el ítem añadido muestra un toast al
   pulsarlo. No se montó ese plugin en este spike.

## 5. Decisiones

| Tema | Decisión | Evidencia |
|---|---|---|
| Binario | `pwsh` primero; `powershell.exe` como fallback | Ambos pasan UTF-8, lector async, System.Speech y MediaPlayer. Arranque mediano 381 vs 363 ms; la diferencia no compensa renunciar a PS7. 5.1 está garantizado en Windows y sirve de respaldo. |
| Control | JSON por línea sobre stdin/stdout con `Console.OpenStandardInput()` + `StreamReader.ReadLineAsync()` | `Console.In.ReadLineAsync()` bloquea (0 ticks). El stream reader mantiene el bucle vivo, atiende en ≤ 45 ms con sondeo de 50 ms y el ida/vuelta cuesta < 1 ms. |
| Named pipe | **No hace falta** | El protocolo por stdin es más barato que el previsto; un pipe añadiría servidor, ACL y otro modo de fallo sin ganancia medida. |
| Fin de locución | Sondeo de `State` cada 50 ms | 36–52 ms de latencia, por debajo de 100 ms; sin event sinks. |
| Rate Google | `Play()` y después `SpeedRatio`, con ≥ 50 ms de margen | Fijarlo antes de `Play()` produce una posición inicial falsa y fin prematuro. |
| Clic | Mantener controles + comandos slash; prueba manual pendiente | Fuente de opencode/OpenTUI y precedente del footer integrado. |

## Sin verificar / riesgos abiertos

- Clic real y comportamiento con `mouse: false` (solo fuente, no ejecución).
- `SpeedRatio` 0,75× y 2,0× en la modalidad “después de Play”; solo 1,5×.
- Voces `... Online` de la lista: no se comprobó si sintetizan sin red. La voz
  por defecto (Sabina Desktop) es offline; la configuración por subcadena
  podría elegir una Online.
- Tabla rate→velocidad de System.Speech: 1,54× con Helena a `Rate = 4`, frente
  a 1,61× en las notas; depende de la voz.
- Endpoint de Google: un solo `200` correcto; no se probaron 429/5xx, reintento
  ni cambios de payload.
- Informes largos, cola de fragmentos, seek y memoria residente (~95 MB según
  el ADR) no se re-midieron.
- El crash de handlers de PowerShell se observó en `pwsh` 7; en 5.1 no se
  probó porque el diseño no usa handlers.

## Reproducción

```powershell
# desde %TEMP%\opencode\tts-spike
bun probe.ts pwsh 50
bun probe.ts powershell.exe 50
bun async-probe.ts pwsh async-stream.ps1
pwsh -NoProfile -STA -File speech2.ps1
pwsh -NoProfile -STA -File speech-poll50.ps1
bun fetch-mp3.ts
pwsh -NoProfile -STA -File media.ps1 .\sample.mp3
pwsh -NoProfile -STA -File media-end2.ps1 .\sample.mp3
pwsh -NoProfile -STA -File combined.ps1 .\sample.mp3
```

# Audio TTS en OpenCode Rune mediante el servicio Audio del host

Status: accepted

OpenCode Rune (GUI) no carga el runtime de la TUI: no lee `.opencode/plugins`, no conoce `tui.tsx` ni OpenTUI, y tiene su propio sistema de plugins (Psychoscript, CommonJS, `plugin.toml`). El plugin de la TUI no puede mostrarse ahí. Para llevar el TTS a Rune se decidió **no portar el worker PowerShell de ADR-0001** y usar en su lugar el servicio `Audio` del host: `Audio.SpeakAsync(text, { voice, rate })` sintetiza con las voces del sistema (en Windows, PowerShell + `System.Speech`, el mismo motor que el worker) y `Audio.VoicesAsync()` las enumera. La configuración vive en el `Store` del plugin y se edita en Settings, no en `opencode-tts.json`.

## Considered Options

- **Portar `player.ts` + `player.ps1` con `Process.Spawn`**: conserva pausa en SAPI y la calibración fina de rate, pero duplica en el plugin un motor que el host ya mantiene y obliga a hablar un protocolo propio por stdin.
- **Motor Google con `Audio.PlayBytesAsync`**: pausa y reanudación reales sobre el clip, pero depende de un endpoint no oficial y de red.
- **Servicio `Audio` del host**: cero procesos propios, cero mantenimiento del motor, voces del sistema y rate por multiplicador. El host solo permite detener el habla, no pausarla.

## Consequences

- La **pausa es por fragmento**: el informe se parte en frases de hasta 200 caracteres y se habla una a una; pausar detiene la utterance en curso y reanudar repite ese fragmento desde su inicio. No hay seek dentro de un fragmento.
- Sin motor Google ni reproducción de MP3 en Rune; el worker de ADR-0001 sigue siendo la implementación de la TUI.
- El rate llega al host como multiplicador y Rune lo convierte a `System.Speech.Rate` con `(rate-1)*10` acotado a [-10, 10], así que por encima de ~3x no acelera más.
- El plugin es Windows-only (`os = ["windows"]`), como el de la TUI.
- Código en `plugins/rune/` (junto al de la TUI, `plugins/tui/`; son dos runtimes distintos y ninguno carga al otro). Instalación: la carpeta se copia a `%APPDATA%\rune-opencode\plugins\tts\` en Windows y a `~/.local/share/rune-opencode/plugins/tts/` en Linux y macOS; Rune pide confianza la primera vez y otra vez cada vez que cambia un archivo.
- **Orden de los mensajes**: el servidor responde una página `desc` (lo más reciente primero) y el host la reordena por `time.created`. El plugin hace el mismo ordenado antes de elegir el informe; fiarse del orden de llegada hacía leer la primera frase del turno ("empiezo por revisar…") en lugar del informe final.
- **Sin volumen para la voz**: `Audio.SpeakAsync` solo acepta `voice` y `rate`. El volumen existe únicamente para clips y vídeo, así que el plugin no ofrece un control de volumen.
- **Controles**: bajo la respuesta (Leer, que pasa a Detener mientras lee; desplegable de voces y botones − / + de velocidad en pasos de 0,25×). No hay píldora sobre el composer ni comandos de texto: en la GUI se usan los botones.
- **Sin pausa**: el host solo permite detener el habla, no pausarla, y al no guardar la posición, reanudar exigiría repetir un fragmento. Se prefiere Detener y volver a empezar.
- **Límite por bytes**: cada llamada admite 32 KiB de UTF-8, así que el corte mide bytes (un acento ocupa dos), no caracteres.
- **Sin deslizador de velocidad**: el contrato no tiene un nodo deslizador y una pista construida a mano con `onDrag` impedía dibujar toda la fila bajo la respuesta (un slot cuyo render falla no vuelve a dibujarse hasta recargar). La velocidad se cambia con botones.
- **Claves únicas por respuesta**: el desplegable de cada respuesta lleva en su `key` el id del mensaje; con una clave compartida, Rune abría el de la primera respuesta.
- Sin tests automatizados de la UI: solo la lógica pura (`report.js`, `fragments.js`, `machine.js`) tiene tests con Bun.

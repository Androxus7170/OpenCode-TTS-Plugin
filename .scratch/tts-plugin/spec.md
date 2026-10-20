# Plugin OpenCode TTS

Status: ready-for-agent

## Problem Statement

Cuando el agente termina un turno, el informe final queda en la TUI como texto: hay que leerlo en pantalla, y en informes largos eso consume tiempo y atención. El usuario quiere escucharlo mientras hace otra cosa, con un control inmediato de la reproducción, sin salir del terminal y sin depender de servicios de nube ni de binarios externos.

Las voces offline de Windows son la opción preferida: no cuestan, no requieren red y no exponen datos. Google Translate queda como alternativa para idiomas o timbres que las voces instaladas no cubren. En ambos casos la velocidad debe ser la misma y configurable, con 1.5 como valor por defecto.

## Solution

Un plugin de la TUI de opencode que lee en voz alta el **informe** del turno, bajo demanda, desde un reproductor propio. Dos controles en la barra de estado (play/pausa y stop) y los comandos slash equivalentes como respaldo. Un único **rate** configurable para ambos motores, 1.5 por defecto. Motor **offline** por defecto y **Google** como opción.

La reproducción es nativa: un proceso auxiliar persistente de Windows sintetiza las voces offline y reproduce los fragmentos de Google, sin ffmpeg, mpv ni addons nativos. El plugin no auto-reproduce, no lee mensajes intermedios y no lee código.

## User Stories

1. Como usuario, quiero pulsar play y escuchar el informe del último turno, para no leerlo en pantalla.
2. Como usuario, quiero pausar y reanudar la lectura, para atender una interrupción sin perder el punto.
3. Como usuario, quiero detener la lectura y volver a empezar, para cortar un informe que ya no me interesa.
4. Como usuario, quiero que el rate sea 1.5 por defecto, para escuchar más rápido sin configurar nada.
5. Como usuario, quiero cambiar el rate una sola vez y que aplique a ambos motores, para no mantener dos ajustes.
6. Como usuario, quiero que el motor offline sea el predeterminado, para no depender de la red ni de un servicio externo.
7. Como usuario, quiero elegir el motor Google por configuración, para idiomas o voces que el sistema no tiene.
8. Como usuario, quiero elegir la voz offline por configuración, para usar la que prefiero entre las instaladas.
9. Como usuario, quiero elegir el idioma de Google por configuración, para que no pronuncie con acento equivocado.
10. Como usuario, quiero que solo se lea el último mensaje del asistente con texto, para no escuchar los "voy a revisar…".
11. Como usuario, quiero que se lea la prosa y las tablas, para no perder información del informe.
12. Como usuario, quiero que los bloques de código se omitan, para no escuchar sintaxis.
13. Como usuario, quiero que el markdown se aplane a texto natural, para no escuchar asteriscos, pipes ni backticks.
14. Como usuario, quiero que el razonamiento y las llamadas a herramientas no se lean, para escuchar solo el resultado.
15. Como usuario, quiero que la reproducción sea siempre manual, para que el agente no hable solo.
16. Como usuario, quiero que un informe nuevo no interrumpa el que estoy escuchando, para terminar de oírlo.
17. Como usuario, quiero que el informe nuevo quede listo para el siguiente play, para escucharlo cuando termine el actual.
18. Como usuario, quiero que pulsar play sin informe no haga nada, para no recibir errores sin sentido.
19. Como usuario, quiero un aviso cuando el informe queda vacío tras quitar el código, para saber por qué no suena.
20. Como usuario, quiero pulsar play/pausa y stop en la barra de estado, para controlar sin recordar comandos.
21. Como usuario, quiero comandos slash de play, pause y stop, para controlar cuando el clic no responde.
22. Como usuario, quiero ver si está sonando o pausado en el control, para saber qué hará el siguiente clic.
23. Como usuario, quiero que el stop reinicie desde el principio, para repetir el informe completo.
24. Como usuario, quiero que la pausa sea inmediata, para no perder frases al reanudar.
25. Como usuario, quiero que un informe largo se lea completo, para no cortar ideas a mitad.
26. Como usuario, quiero que los acentos y caracteres españoles se pronuncien bien, para no oír texto corrupto.
27. Como usuario, quiero que un fallo del motor muestre un aviso y detenga la lectura, para saber que no sigue.
28. Como usuario, quiero que un fallo de Google no cambie de motor en silencio, para mantener el control.
29. Como usuario, quiero que el proceso auxiliar se cierre al salir del TUI, para no dejar procesos colgados.
30. Como usuario, quiero que un proceso caído se recupere en el siguiente play, para no reiniciar opencode.
31. Como usuario, quiero que una configuración inválida use los valores por defecto, para que el plugin nunca rompa el TUI.
32. Como usuario, quiero que el plugin funcione solo en Windows, para no prometer soporte que no existe.
33. Como usuario, quiero que la reproducción no añada dependencias al sistema, para no instalar ffmpeg ni reproductores.
34. Como usuario, quiero instalar el plugin como paquete npm, para usarlo en cualquier proyecto.
35. Como mantenedor, quiero que el paquete se pueda publicar tal cual, para no rearmarlo después.

## Implementation Decisions

- **Paquete npm** `opencode-plugin-tts`, ESM, TypeScript fuente, con `exports["./tui"]` para la mitad TUI. Incluye una mitad de servidor no-op: un paquete declarado en la configuración de opencode exige entrypoint de servidor, aunque toda la lógica viva en la TUI. Sin dependencias de runtime; solo peers (`@opencode/plugin`, OpenTUI, Solid).
- **Carga local**: el paquete es a la vez el directorio que opencode descubre; los entrypoints deben estar en la raíz del directorio, no bajo `src/`.
- **Detección del turno**: suscripción a los eventos terminales `session.execution.succeeded` y `session.execution.failed`. No se usa `session.idle` (mismo instante, evita duplicados) ni `session.execution.interrupted`.
- **Selección del informe**: desde el final de la lista de mensajes, se para en el primer mensaje de usuario y se toma el primer mensaje del asistente que contenga al menos una parte de texto. Se concatenan solo las partes de texto. Nada de heurísticas sobre razonamiento o herramientas.
- **Sin auto-play**: el informe detectado se guarda como último informe y solo suena al pulsar play.
- **Aplanado de markdown**: transformación por líneas. Se omiten los bloques cercados con ``` o ~~~; las tablas pierden la fila separadora y unen celdas con coma; se quitan encabezados, citas, viñetas, numeración, énfasis, etiquetas HTML y marcas de código inline; los enlaces conservan su etiqueta y las imágenes se omiten. Si el resultado queda vacío, play no hace nada y se avisa.
- **Motor**: interfaz única con dos implementaciones, `sapi` (motor offline) y `google`. `sapi` es el valor por defecto. El motor se elige por configuración y no cambia solo ante un fallo.
- **Rate**: un único multiplicador, por defecto 1.5, rango 0.75–2.0, compartido por ambos motores. En offline se traduce a un rate entero con una tabla medida; en Google se aplica como velocidad de reproducción, lo que altera el tono (límite conocido y documentado).
- **Reproductor**: un único proceso PowerShell persistente por sesión de TUI, arrancado en el primer play y cerrado en el `dispose`. Prefiere PowerShell 7 y cae a Windows PowerShell 5.1. Usa `System.Speech` para voces offline y WPF `MediaPlayer` para MP3; sin binarios externos.
- **Protocolo del reproductor**: JSON por línea sobre stdin/stdout, texto siempre como dato JSON, nunca interpolado en una línea de comandos. Órdenes: `speak`, `play`, `pause`, `resume`, `stop`, `voices`. Eventos: `started`, `ended`, `error`. Cada orden lleva `id`; los eventos lo referencian.
- **Detección de fin**: sondeo cada 50 ms del estado del sintetizador o de la posición del `MediaPlayer`; sin event sinks ni dispatcher. UTF-8 forzado en entrada y salida.
- **Estados**: `idle → starting → playing ↔ paused → idle`. `starting` cubre el arranque del proceso; si tarda más de 2 s, se avisa. Stop vuelve a `idle`.
- **Informe nuevo mientras suena**: no se interrumpe; queda como último informe. En pausa, un informe nuevo descarta la sesión pausada y vuelve a `idle`.
- **Controles**: dos ítems en la barra de estado del prompt, con `onMouseUp`. Play/pausa alterna; stop cancela y reinicia. Sin keybinds. Estados visuales: `▶` en idle o pausado, `⏸` mientras suena, `■` atenuado en idle.
- **Comandos slash**: `/tts-play` inicia o reanuda, `/tts-pause` pausa, `/tts-stop` detiene. Son el respaldo documentado del clic, que no está garantizado por la API de plugins.
- **Configuración**: opciones del plugin `engine` (`sapi` | `google`), `rate` (1.5), `voice` (subcadena; vacío = voz del sistema) y `language` (código para Google; vacío = idioma del sistema (subtag primario)). Valores inválidos caen a los defaults con aviso.
- **Google**: petición `batchexecute` sin token, con user agent de navegador, timeout de 8 s y un reintento ante 429/5xx. La respuesta puede ser HTTP 200 sin audio: payload nulo es error. Troceo por frases con `Intl.Segmenter`, agrupadas hasta 180 caracteres; frases o palabras mayores se parten por palabra o grafema. Prefetch del fragmento siguiente. Temporales en el directorio temporal del sistema, borrados al terminar o parar.
- **Errores**: aviso por toast y parada; sin fallback silencioso entre motores. Proceso caído: aviso una vez y respawn en el siguiente play.
- **Plataforma**: Windows-only en v1. La interfaz de reproductor queda aislada para que un backend Linux sea una implementación nueva, no un rediseño. No se promete soporte en otros sistemas.

## Testing Decisions

Un buen test verifica comportamiento externo observable: qué texto se prepara, qué órdenes recibe el reproductor y en qué estado queda el servicio. No verifica estructura interna, nombres de funciones ni detalles de implementación.

**Seam principal (unitario, el más alto posible)**: el servicio TTS con un reproductor falso inyectado. Cubre de una vez la selección del informe, el aplanado, el troceo, el rate y la máquina de estados, sin lanzar procesos ni TUI. Casos: informe con código, tablas, enlaces y acentos; informe solo de código; sin informe; play/pausa/stop; stop y replay; informe nuevo mientras suena; informe nuevo en pausa; rate 1.0/1.5/2.0; motor Google con fragmentos de 180 caracteres o menos.

**Seam de integración**: el proceso PowerShell real, mediante un script de smoke que habla el protocolo directamente: voces listadas, speak/pause/resume/stop, reproducción de un MP3, UTF-8 y evento `ended`. No pasa por opencode ni por la TUI.

**Verificación manual end-to-end**: un turno real en opencode, clic en los dos controles, comandos slash, y confirmación de que solo se lee el informe.

**Prior art**: no hay tests en el repo; se usa el runner de Bun con tests table-driven. Los tres módulos puros no se testean por separado: el seam del servicio los cubre.

## Out of Scope

- Resaltado, salto por clic y panel lateral (fase 2).
- Auto-play.
- Cola de informes o reproducción concurrente.
- Linux y macOS.
- Voces naturales de Windows 11 (no son SAPI).
- Google Cloud TTS.
- UI de ajustes.
- Keybinds.
- Publicación efectiva en npm (el paquete queda publicable; publicar es una orden aparte).
- SSML, estilos de voz y habla parcial por streaming.

## Further Notes

- **Riesgo Google**: endpoint no oficial, `robots.txt` lo desdispone y los ToS prohíben el acceso automatizado. Puede cambiar o limitar sin aviso; por eso el motor offline es el defecto.
- **Riesgo de tono**: a 1.5× el motor Google sube el tono; no hay rate nativo ni ffmpeg instalado.
- **Riesgo de clic**: el ratón en slots no está documentado como API de plugin, aunque `mouse` sea `true` por defecto y el repo use `onMouseUp`. Los comandos slash son el respaldo.
- **Riesgo de subagentes**: una sesión de subagente que termine puede reemplazar el último informe; sin auto-play el impacto es bajo.
- **Fase 2**: panel lateral con el informe completo, resaltado por palabra en offline (eventos de progreso) y por frase en Google (sin timing), y salto al hacer clic. Requiere una vista propia porque el transcript no es extensible.
- **ADR-0001** (`docs/adr/0001-audio-tts-via-powershell-persistente.md`): registra la decisión del proceso PowerShell persistente, las alternativas descartadas (mpv, ffmpeg, addon nativo) y sus consecuencias (Windows-only, ~95 MB residente, cero dependencias externas).

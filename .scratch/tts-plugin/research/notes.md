# Notas de investigación — TTS plugin

Verificado el 2026-10-20 en esta máquina, salvo donde se indique. Estas notas son contexto para los implementadores; el spec y el ticket mandan.

## Entorno

- opencode **v2.0.32** (`opencode --version`); paquete de plugin `@opencode/plugin@2.0.32`.
- Bun 1.4.2, Node 26.7.0, npm 12.2.0.
- `pwsh` 7.6.7 en PATH (alias de WindowsApps); Windows PowerShell 5.1 disponible.
- `ffmpeg`, `ffplay` y `mpv` **no** están instalados. No se añaden.
- `mouse` vale `true` por defecto; el `cli.json` del usuario no lo desactiva.

## 1. Carga de plugins en v2

- Paquete ESM: `"type": "module"`, `"exports": { ".": "./index.ts", "./tui": "./tui.tsx" }`.
- Un paquete listado en `opencode.json` → `plugins` **exige entrypoint de servidor** (raíz o `./server`). Sin él: `LoadError`. Un paquete solo-TUI debe ir en `cli.json` → `plugins`.
- Discovery local: directorios bajo `.opencode/plugins/` (proyecto) o `<config>/plugins/`. Los entrypoints se resuelven **en la raíz del directorio**: `index.ts`/`server.ts` y `tui.tsx`. No se consulta `package.json#exports` para directorios locales. Los helpers pueden vivir en `src/`.
- Contexto de la mitad TUI: `options, location, app, renderer, client, data, attention, theme, themeMode, markdown, keymap, storage, ui`.
- Slot: `ui.slot({ append: "prompt.footer.status", render })`. El render recibe solo datos del slot; el ratón se maneja con props JSX `onMouseUp` (no `onClick`).
- Comandos: `keymap.layer(() => ({ commands: [{ id, slash: { name, arguments }, run }] }))`.
- Avisos: `ui.toast.show({ title, message, variant, duration })`.
- Eventos: `context.data.on(type, handler)`; devolver cleanup en el `setup`.
- Mensajes: `context.data.session.message.list(sessionID)` → `SessionMessageInfo[]`. El mensaje del asistente tiene `content[]` discriminado por `type`: `text`, `reasoning`, `tool`.
- Eventos de fin de turno: `session.execution.succeeded` / `.failed` / `.interrupted` (durables, uno por periodo ocupado). `session.idle` es efímero y ocurre en el mismo instante: no suscribir ambos.
- No hay API de audio arbitrario: `attention.notify` solo acepta seis nombres de sonido.
- No hay slot para el transcript. Slots disponibles: `app`, `home.footer`, `home.footer.status`, `prompt.footer`, `prompt.footer.status`, `prompt.footer.file`, `session.composer.top`, `session.panel`, `sidebar.content`, `sidebar.footer`.
- Opciones del plugin: entrada `{ package, options }` en `plugins`; llegan en `context.options`.
- No hay sandbox: lanzar procesos, escribir archivos y abrir sockets es esperado; el plugin debe limpiar lo que crea.

## 2. Google Translate TTS

Petición actual (sin token, verificado):

```
POST https://translate.google.com/_/TranslateWebserverUi/data/batchexecute
     ?rpcids=jQ1olc&hl=en&rt=c
Content-Type: application/x-www-form-urlencoded

f.req=[[["jQ1olc","[\"<texto>\",\"<lang>\",null]",null,"generic"]]]
```

- UA de navegador. Timeout 8 s. Un reintento ante 429/5xx.
- Respuesta: primera línea `)]}'`, luego JSON; buscar la fila con `jQ1olc`; `JSON.parse(fila[2])[0]` es el MP3 en base64.
- **HTTP 200 puede no traer audio**: payload nulo = error.
- Límite observado: **200 caracteres** (201 → 400 en `/translate_tts`, y 200 sin payload en batchexecute). Usar 180 como margen.
- Formato: MPEG-2 Layer III, 24 kHz mono, 64 kbps. Trozos consecutivos se pueden concatenar sin hueco (verificado).
- Sin rate nativo. read-aloud lo reproduce a 1.1×; aquí se usa `SpeedRatio`, que sube el tono.
- `robots.txt` de translate.google.com desdispone `/translate_t`; endpoint no oficial. Motor offline por defecto.

## 3. Voces offline (System.Speech)

```powershell
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$s.GetInstalledVoices() | % { $_.VoiceInfo.Name + ' | ' + $_.VoiceInfo.Culture }
$s.SelectVoice('Microsoft Zira Desktop'); $s.Rate = 4   # -10..10
$s.SpeakAsync('texto'); $s.Pause(); $s.Resume(); $s.SpeakAsyncCancelAll()
```

- Rate medido: 0 → 1.00×; 3 → 1.44×; 4 → 1.61×; 5 → 1.80×; 6 → 1.98×; 10 → 2.67×.
- `State`: `Speaking → Paused → Speaking → Ready`. Sirve para detectar el fin por sondeo.
- `SpeakProgress` da posición de carácter y `AudioPosition` (solo necesario para la fase 2).
- Las voces naturales de Windows 11 no son SAPI; solo las clásicas.
- Arranque en frío: ~350 ms; ~95 MB residentes.

## 4. Reproducción de MP3 (WPF MediaPlayer)

```powershell
Add-Type -AssemblyName PresentationCore
$p = New-Object System.Windows.Media.MediaPlayer
$p.Open([Uri]$path); $p.SpeedRatio = 1.5; $p.Play()
$p.Pause(); $p.Position; $p.Stop(); $p.Close()
```

- Funciona sin ventana; `Position` avanza y se congela en pausa (verificado).
- `MediaEnded` necesita pump de dispatcher; **no usarlo**: sondear `Position >= NaturalDuration - 50ms`.
- `SpeedRatio` cambia la velocidad; no preserva el tono.
- Escribir los MP3 en `%TEMP%\opencode-tts\` y borrarlos al terminar o parar.

## 5. Protocolo del proceso auxiliar

- Un `pwsh -NoProfile -STA -ExecutionPolicy Bypass -File <script>` por sesión de TUI.
- JSON por línea sobre stdin/stdout; UTF-8 forzado en ambos.
- Órdenes: `speak`, `play`, `pause`, `resume`, `stop`, `voices`. Eventos: `started`, `ended`, `error`, con `id`.
- Bucle: `[Console]::In.ReadLineAsync()` pendiente + sondeo cada 50 ms del estado del motor. Si el stdin asíncrono no se comporta bajo `-File`, cambiar a named pipe local (sin firewall).
- El texto va como dato JSON, nunca interpolado en una línea de comandos.

## 6. Riesgos abiertos

- Spawn de `pwsh` desde Bun no probado (probado desde PowerShell).
- `System.Speech` verificado en 7.6.7, no en 5.1.
- `onMouseUp` en slots: el repo lo usa, pero no está documentado como API; el clic requiere prueba manual.
- Endpoint de Google no oficial; puede cambiar o limitar.
- Subagentes pueden reemplazar el último informe; sin auto-play el impacto es bajo.

## Fuentes

- https://opencode.ai/v2/docs/build/plugins
- https://opencode.ai/v2/docs/build/plugins/cli
- https://opencode.ai/v2/docs/plugins/
- https://github.com/anomalyco/opencode (packages/plugin/src/host.ts, packages/tui/src/plugin/*, packages/schema/src/session-message.ts)
- https://github.com/ken107/read-aloud (js/google-translate.js, js/speech.js, LICENSE MIT)
- https://learn.microsoft.com/dotnet/api/system.speech.synthesis.speechsynthesizer
- https://learn.microsoft.com/dotnet/api/system.windows.media.mediaplayer

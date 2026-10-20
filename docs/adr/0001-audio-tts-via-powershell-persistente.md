# Audio TTS mediante un proceso PowerShell persistente

Status: accepted

El plugin de TUI necesita reproducir voz y la API de plugins no expone audio arbitrario: solo seis sonidos nombrados. En Windows hay que sintetizar voces offline (SAPI), reproducir MP3 de Google y permitir pausa, reanudación y stop. Decidimos mantener **un único proceso PowerShell hijo de larga vida**, con `System.Speech` para las voces offline y WPF `MediaPlayer` para los MP3, hablando JSON por línea sobre stdin/stdout y sondeando el estado cada 50 ms. Así no hace falta ningún binario externo en la máquina del usuario.

## Considered Options

- **mpv con IPC**: control total y seek preciso, pero exige que el usuario instale mpv.
- **ffmpeg/ffplay**: preserva el tono al acelerar, pero no está instalado y no ofrece pausa/reanudación cómoda.
- **Addon nativo de audio**: sin binarios externos, pero requiere node-gyp, MSVC y cobertura NAPI incierta en Bun.
- **Navegador oculto**: reproduce y pausa bien, pero añade un navegador entero al proceso.
- **COM `SAPI.SpVoice` solo**: funciona, pero sin eventos de palabra y con menos control que `System.Speech`.

## Consequences

- Windows-only: un backend Linux sería una implementación nueva de la interfaz de reproductor.
- ~95 MB residentes y ~350 ms de arranque en frío; el proceso se arranca en el primer play.
- Sin seek preciso dentro de un fragmento; el stop reinicia la lectura.
- A 1.5× el motor Google sube el tono, porque `MediaPlayer` acelera sin preservar pitch.
- Depende de que `System.Speech` y WPF funcionen en la versión de PowerShell disponible; se prefiere PowerShell 7 y se cae a 5.1.

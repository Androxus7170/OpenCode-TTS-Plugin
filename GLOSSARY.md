# Plugin OpenCode TTS

Contexto de un plugin que lee en voz alta el informe final del agente en la TUI de opencode. El vocabulario distingue qué parte de la conversación se lee, con qué voz y cómo se controla la reproducción.

## Language

### Contenido

**Informe**:
El último mensaje del asistente con texto dentro de un turno. Es la única unidad que se lee en voz alta.
_Avoid_: output, salida, respuesta, mensaje final, report

**Turno**:
El intervalo entre el mensaje del usuario y el momento en que el agente queda idle; puede contener varios mensajes del asistente.
_Avoid_: ciclo, iteración

**Mensaje del asistente**:
Un mensaje producido por el agente, compuesto por partes de texto, razonamiento y herramientas.
_Avoid_: respuesta del modelo

**Parte de texto**:
El segmento de prosa de un mensaje del asistente. Solo las partes de texto se leen.
_Avoid_: contenido, bloque

**Fragmento**:
La unidad de texto que se envía al motor Google, acotada por el límite de longitud del proveedor.
_Avoid_: chunk, trozo, segmento

### Reproducción

**Motor**:
La fuente de voz: offline o Google. Se elige por configuración.
_Avoid_: engine, backend, proveedor

**Motor offline**:
El que sintetiza con las voces instaladas en Windows, sin conexión a red. En la configuración se identifica como `sapi`.
_Avoid_: motor local, motor nativo

**Motor Google**:
El que sintetiza con el servicio de Google Translate.
_Avoid_: motor online, Google Cloud

**Rate**:
El multiplicador de velocidad de reproducción, único y compartido por ambos motores. Por defecto 1.5.
_Avoid_: velocidad, speed, tempo

**Reproductor**:
El componente que posee la sesión de audio y su estado: idle, sonando o pausado.
_Avoid_: player, gestor de audio

### Interfaz

**Controles**:
Los dos ítems clicables de la barra de estado: play/pausa y stop.
_Avoid_: botones, widgets

**Comando slash**:
El respaldo de los controles cuando el clic no está disponible: play, pause y stop invocados desde la línea de comandos del TUI.
_Avoid_: atajo, keybind

### Fase 2

**Panel**:
La vista lateral del TUI que muestra el informe para resaltado y salto.
_Avoid_: sidebar

**Resaltado**:
La marca visual sobre la frase o palabra que se está leyendo.
_Avoid_: highlight

**Salto**:
Mover la reproducción a la posición del informe donde se hizo clic.
_Avoid_: seek

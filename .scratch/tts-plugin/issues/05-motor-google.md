# 05: Motor Google

**What to build:** el mismo informe, leído con el motor Google cuando se configura así. Troceo silencioso por debajo del límite del proveedor, reproducción continua gracias al prefetch, temporales limpios y errores visibles. El rate compartido se aplica como velocidad de reproducción.

**Blocked by:** 03 (Lectura offline de punta a punta).

**Status:** ready-for-agent

- [ ] Con `engine: "google"`, `/tts-play` lee el informe completo.
- [ ] Ningún fragmento supera 180 caracteres; las frases y palabras más largas se parten sin perder texto.
- [ ] El fragmento siguiente se prefetcha mientras suena el actual; no hay silencios largos entre fragmentos.
- [ ] Una respuesta HTTP 200 con payload nulo se trata como error y se avisa.
- [ ] Ante 429 o 5xx se reintenta una vez; si vuelve a fallar, se detiene con aviso y no se cambia de motor en silencio.
- [ ] Los temporales se borran al terminar, al parar y al cerrar el TUI.
- [ ] `language` vacío usa el locale del sistema; configurado, se respeta.
- [ ] El rate se aplica como velocidad de reproducción; el cambio de tono queda documentado como límite.
- [ ] El troceo se cubre en el seam del servicio con reproductor falso.

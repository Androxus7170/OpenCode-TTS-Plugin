# 02: Carga del paquete y camino del informe hasta texto

**What to build:** el plugin carga en el TUI de opencode y el camino del informe llega hasta un texto hablable. Al terminar un turno, el plugin guarda el informe; `/tts-play` lo aplana y lo muestra en un aviso. Todavía no suena nada: el corte termina en el texto preparado, verificado de punta a punta.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] El paquete carga en opencode v2 con su mitad de servidor no-op y su mitad TUI, sin errores al iniciar.
- [ ] Tras un turno, el informe guardado es el último mensaje del asistente con texto; los mensajes intermedios y las partes de razonamiento o herramientas quedan fuera.
- [ ] El aplanado omite bloques cercados, aplana tablas quitando la fila separadora, elimina encabezados, citas, viñetas, enlaces e imágenes, y conserva acentos.
- [ ] Un informe compuesto solo de código se detecta como vacío y `/tts-play` lo avisa.
- [ ] `/tts-play` sin informe no hace nada.
- [ ] No hay auto-play: el informe solo se prepara al terminar el turno.
- [ ] El servicio se testea en su seam con un reproductor falso: selección del informe y aplanado.
- [ ] El plugin no añade dependencias de runtime.

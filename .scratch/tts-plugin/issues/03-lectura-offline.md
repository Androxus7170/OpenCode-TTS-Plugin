# 03: Lectura offline de punta a punta

**What to build:** el informe se escucha con las voces offline de Windows. Un único proceso persistente sintetiza, y los comandos slash controlan la reproducción: play, pause y stop. El rate por defecto es 1.5 y la pausa es real, no un corte por frase.

**Blocked by:** 01 (Spike de viabilidad del reproductor y del clic), 02 (Carga del paquete y camino del informe hasta texto).

**Status:** ready-for-agent

- [ ] `/tts-play` lee el informe completo desde el principio con la voz offline.
- [ ] `/tts-pause` pausa en 100 ms o menos; `/tts-play` reanuda desde el mismo punto.
- [ ] `/tts-stop` cancela y vuelve a idle; un play posterior reinicia desde el principio.
- [ ] El rate por defecto es 1.5; 1.0, 1.5 y 2.0 producen velocidades distinguibles y aplican al motor.
- [ ] Los acentos y signos españoles se pronuncian correctamente.
- [ ] El proceso se lanza en el primer play y se reutiliza; no se lanza uno por informe.
- [ ] El servicio expone su estado (idle, starting, playing, paused) y los comandos slash lo respetan.
- [ ] El seam del servicio, con reproductor falso, cubre la máquina de estados, el rate y el stop con reinicio.
- [ ] No se registra ningún keybind.

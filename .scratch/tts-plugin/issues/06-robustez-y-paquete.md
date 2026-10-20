# 06: Robustez y paquete publicable

**What to build:** el cierre que cruza los tres caminos de reproducción: configuración inválida sin romper el TUI, recuperación tras una caída del proceso, cierre limpio al salir, comportamiento con informes nuevos y empaquetado npm que incluya el proceso auxiliar.

**Blocked by:** 03 (Lectura offline de punta a punta), 04 (Controles clicables en la barra de estado), 05 (Motor Google).

**Status:** ready-for-agent

- [ ] Una configuración inválida cae a los valores por defecto con aviso, sin romper el TUI.
- [ ] Si el proceso muere, se avisa una vez y se relanza en el siguiente play.
- [ ] Al salir del TUI el proceso se cierra; no quedan procesos huérfanos.
- [ ] Un informe nuevo mientras suena no interrumpe; queda listo para el siguiente play.
- [ ] Un informe nuevo en pausa descarta la sesión pausada y vuelve a idle.
- [ ] `npm pack` incluye los entrypoints y el script del proceso auxiliar; una instalación desde el tarball carga el plugin.
- [ ] El README documenta instalación, configuración y límites: Google no oficial, tono a 1.5, voces SAPI clásicas, Windows-only y clic no documentado.
- [ ] La suite de tests queda verde.

# 04: Controles clicables en la barra de estado

**What to build:** los dos controles visibles en la barra de estado de la sesión, con su estado reflejado y el clic como forma principal de control. Play/pausa alterna; stop cancela y reinicia. Los comandos slash siguen disponibles como respaldo.

**Blocked by:** 01 (Spike de viabilidad del reproductor y del clic), 03 (Lectura offline de punta a punta).

**Status:** ready-for-agent

- [ ] Dos ítems visibles en la barra de estado durante la sesión.
- [ ] El clic en play/pausa inicia, pausa o reanuda según el estado actual.
- [ ] El clic en stop cancela y vuelve a idle.
- [ ] Los símbolos reflejan el estado: `▶` en idle o pausado, `⏸` mientras suena, `■` atenuado en idle.
- [ ] Con el mouse desactivado el clic no dispara, y los comandos slash siguen funcionando.
- [ ] No se registra ningún keybind.

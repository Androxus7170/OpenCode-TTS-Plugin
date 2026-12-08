# OpenCode TTS

Lee en voz alta la respuesta del asistente en OpenCode. Un solo repositorio, dos plugins para dos programas distintos:

| | TUI | Rune (GUI) |
| --- | --- | --- |
| Para | OpenCode en la terminal | [OpenCode Rune](https://github.com/anomalyco/opencode-rune), la app de escritorio |
| Carpeta | [`plugins/tui`](plugins/tui) | [`plugins/rune`](plugins/rune) |
| Instalación | paquete de npm o copia a `.opencode/plugins/` | copia a la carpeta de plugins de Rune |
| Sistemas | Windows | Windows, macOS, Linux |
| Voz | Google (online) o SAPI (offline) | el sintetizador del sistema |
| Controles | barra de estado y comandos `/tts-*` | botones bajo cada respuesta |
| Pausa | sí | no (solo detener) |

Ninguno de los dos funciona en el otro programa: la TUI y Rune usan sistemas de plugins incompatibles.

## ¿Cuál necesito?

- Usas OpenCode **en la terminal** → [`plugins/tui`](plugins/tui).
- Usas **Rune**, la aplicación de escritorio → [`plugins/rune`](plugins/rune).

## Instalación rápida

### Rune (GUI)

Copia `plugins/rune` a la carpeta de plugins de Rune con el nombre `tts`, reinicia Rune y acepta **Enable plugin "TTS"?**.

| Sistema | Carpeta |
| --- | --- |
| Windows | `%APPDATA%\rune-opencode\plugins\tts` |
| macOS | `~/Library/Application Support/rune-opencode/plugins/tts` |
| Linux | `~/.local/share/rune-opencode/plugins/tts` |

Linux necesita `espeak-ng` (con `speech-dispatcher` además, Rune corta la lista de voces en 512 y muchos idiomas no aparecen). Los comandos exactos y la resolución de problemas están en el [README de Rune](plugins/rune#instalación).

### TUI

```sh
opencode plugin add opencode-tts-plugin
```

También se puede instalar copiando la carpeta o desde un tarball; véase el [README de la TUI](plugins/tui#instalación-como-paquete).

## Para agentes de IA

Si te piden instalar o configurar «el TTS de OpenCode», sigue estos pasos.

1. **Identifica el programa.** ¿El usuario usa OpenCode en la terminal (TUI) o la aplicación de escritorio OpenCode Rune? Si no está claro, pregunta antes de instalar: los plugins no son intercambiables.
2. **Elige la carpeta.** TUI → `plugins/tui`. Rune → `plugins/rune`. No instales la otra.
3. **Instala:**

   **Rune.** Copia el *contenido* de `plugins/rune` (sin `*.test.js` ni `README.md`) a la carpeta de destino con el nombre `tts`, de modo que `plugin.toml` quede directamente dentro:

   ```sh
   # Windows (PowerShell)
   New-Item -ItemType Directory -Force "$env:APPDATA\rune-opencode\plugins\tts" | Out-Null
   Copy-Item plugins\rune\* "$env:APPDATA\rune-opencode\plugins\tts" -Recurse -Exclude '*.test.js'

   # Linux
   mkdir -p ~/.local/share/rune-opencode/plugins/tts && cp -R plugins/rune/. ~/.local/share/rune-opencode/plugins/tts/

   # macOS
   mkdir -p "$HOME/Library/Application Support/rune-opencode/plugins/tts" && cp -R plugins/rune/. "$HOME/Library/Application Support/rune-opencode/plugins/tts/"
   ```

   En Linux comprueba que hay sintetizador (`command -v espeak-ng`); si no, instala `espeak-ng`. No instales `speech-dispatcher`: `spd-say -L` devuelve 14 806 voces y Rune corta en 512, así que los idiomas que van detrás de esa primera tanda no aparecen.

   **TUI.** Prefiere el paquete: `opencode plugin add opencode-tts-plugin`. Solo en Windows.

4. **Verifica.** Rune: `opencode-desktop --plugin-index` (con Rune cerrado) debe listar el plugin `tts`; al abrirlo pide confianza una vez. TUI: `opencode plugin list`.
5. **Dile al usuario** que reinicie el programa. En Rune, bajo cada respuesta del asistente deben aparecer Leer, el desplegable de voz y los botones de velocidad.

Rune no tiene gestor de plugins ni lee paquetes de npm: no intentes `npm install` ni `opencode plugin add` para el plugin de Rune.

## Desarrollo

```sh
bun test plugins/tui          # TUI: lógica, worker de PowerShell y reproductor
bun test plugins/rune/init.test.js
```

| Carpeta | Contenido |
| --- | --- |
| `plugins/tui/` | Plugin de la TUI: `index.ts`, `tui.tsx`, `src/` y `test/`. |
| `plugins/rune/` | Plugin de Rune: `plugin.toml`, `init.js` y el resto de módulos. |
| `docs/adr/` | Decisiones de diseño: [0001](docs/adr/0001-audio-tts-via-powershell-persistente.md) (TUI) y [0002](docs/adr/0002-audio-tts-en-rune-con-el-servicio-audio-del-host.md) (Rune). |
| `docs/agents/` | Convenciones del repositorio para agentes. |

Para publicar una versión: el paquete de la TUI se publica en npm desde `plugins/tui` (`npm publish`), y el de Rune se distribuye como un zip de `plugins/rune` adjunto al release de GitHub.

## Licencia

MIT. Consulta [LICENSE](LICENSE).

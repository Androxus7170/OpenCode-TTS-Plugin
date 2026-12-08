# TTS para OpenCode Rune

Lee en voz alta una respuesta del asistente con la voz del sistema, en la GUI de escritorio de OpenCode ([Rune](https://github.com/anomalyco/opencode-rune)).

Bajo cada respuesta, junto al botón Copiar:

- **Leer**: reproduce esa respuesta. Mientras suena, el mismo botón es **Detener**.
- **Voz**: desplegable con las voces instaladas en el sistema.
- **Velocidad**: botones − / + en pasos de 0,25× (de 0,75× a 4×).

La voz, el idioma de las voces y la velocidad también se cambian en Settings. **Idioma de las voces** deja en el desplegable solo las voces de ese idioma (por defecto el de la aplicación; «Todos los idiomas» las muestra todas). No hay pausa: Detener corta la lectura y Leer vuelve a empezar.

- Lee la respuesta completa de una tirada, sin cortes entre párrafos.
- No lee bloques de código ni los pasos intermedios del agente.
- Sin auto-play y sin comandos de texto: todo se hace con los botones.
- Windows, macOS y Linux. Usa el sintetizador del propio sistema (SAPI, `say` o `speech-dispatcher`/`espeak-ng`); no necesita red ni binarios externos.

## Instalación

Rune no tiene gestor de plugins ni lee paquetes de npm: la instalación es copiar la carpeta `plugins/rune` de este repositorio a la carpeta de plugins de Rune, con el nombre `tts`.

| Sistema | Carpeta de destino |
| --- | --- |
| Windows | `%APPDATA%\rune-opencode\plugins\tts` |
| macOS | `~/Library/Application Support/rune-opencode/plugins/tts` |
| Linux | `~/.local/share/rune-opencode/plugins/tts` |

Dentro de esa carpeta `tts` deben estar `plugin.toml`, los archivos `.js`, `locales/` e `icons/` directamente, sin una subcarpeta intermedia. Después reinicia Rune y acepta **Enable plugin "TTS"?**; vuelve a preguntar cada vez que cambie un archivo del plugin.

Windows (PowerShell), desde la raíz de este repositorio:

```powershell
New-Item -ItemType Directory -Force "$env:APPDATA\rune-opencode\plugins\tts" | Out-Null
Copy-Item plugins\rune\* "$env:APPDATA\rune-opencode\plugins\tts" -Recurse -Exclude '*.test.js'
```

Linux y macOS:

```sh
dest=~/.local/share/rune-opencode/plugins/tts   # macOS: "$HOME/Library/Application Support/rune-opencode/plugins/tts"
mkdir -p "$dest" && cp -R plugins/rune/. "$dest"
```

Linux necesita un sintetizador instalado; sin él la lectura falla sin aviso:

```sh
sudo apt install espeak-ng
```

`espeak-ng` basta. Si además instalas `speech-dispatcher`, Rune lista las voces con `spd-say -L`: son 14 806 entradas (cada idioma de espeak-ng por cada variante) y Rune corta la lista en 512, así que los idiomas que caen detrás de esa primera tanda alfabética no aparecen en el desplegable. Con `espeak-ng` solo, la lista es la del motor (unas 141 voces) y el idioma se puede filtrar.

Para comprobar que Rune lo cargó (con Rune cerrado): `opencode-desktop --plugin-index`.

## Desarrollo

Para probar sin instalarlo ni aceptar la confianza: `opencode-desktop --plugin-dir plugins/rune --plugin-hot`.

Tests de la lógica pura (informe, fragmentos, estado y las propiedades de interfaz que usa la fila):

```sh
bun test plugins/rune/init.test.js
```

| Archivo | Qué hace |
| --- | --- |
| `plugin.toml` | Manifiesto: id, versión, plataformas y la versión de la API de Rune que necesita. |
| `init.js` | Entrada: los botones bajo la respuesta, los ajustes y la reproducción. |
| `machine.js` | Estado de la reproducción. |
| `report.js` | Elige la respuesta y la deja en texto legible en voz alta. |
| `fragments.js` | El corte por tamaño (32 KiB por llamada). |
| `locales/`, `icons/` | Textos en español e inglés, y los iconos. |

El manifiesto declara `contract = "1.15"`: la versión de la API de Rune que necesita el plugin. Las decisiones de diseño están en [`docs/adr/0002`](../../docs/adr/0002-audio-tts-en-rune-con-el-servicio-audio-del-host.md).

## Licencia

MIT. Consulta [LICENSE](../../LICENSE).

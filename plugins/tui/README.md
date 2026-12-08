# opencode-tts-plugin

Lee en voz alta el **informe** del último turno en la TUI de opencode. Windows únicamente. Requiere OpenCode v2 (`@opencode/plugin >=2.0.32 <3`).

- Motor Google por defecto; requiere red y usa un endpoint no oficial (ver Límites).
- Motor SAPI offline opcional con las voces instaladas, sin red ni binarios externos.
- Un único rate, 2 por defecto, compartido por ambos motores; Google se limita a 4.0×.
- Controles en la barra de estado y comandos slash de respaldo.
- Sin auto-play: el informe solo suena al pulsar play.

## OpenCode Rune (GUI)

La TUI y la GUI de OpenCode usan sistemas de plugins distintos y este paquete solo funciona en la TUI. Para la GUI (OpenCode Rune) existe un segundo plugin, en `.opencode/plugins/tts-rune/`, que lee el informe con la voz del sistema a través del servicio `Audio` del propio Rune (sin worker PowerShell ni motor Google).

Instálalo copiando esa carpeta a `%APPDATA%\rune-opencode\plugins\tts\` y reinicia Rune: pedirá confianza la primera vez. Añade bajo cada respuesta del asistente, junto al botón Copiar, un botón «Leer en voz alta» que se convierte en Detener mientras lee, un desplegable con las voces instaladas y botones − / + para la velocidad (paso 0,25×); también los mismos ajustes de velocidad y voz en Settings. No añade comandos de texto: en la GUI todo se hace con esos botones. Lee el informe final del turno, no las frases intermedias. Para probarlo sin instalarlo: `opencode-desktop --plugin-dir <ruta a tts-rune> --plugin-hot`. No hay pausa: Detener corta la lectura y volver a pulsar play la empieza de nuevo.

## Instalación local

Copia este directorio a `.opencode/plugins/tts/` del proyecto (o a `<config>/plugins/tts/` para todos los proyectos). opencode descubre el directorio automáticamente y carga `index.ts` y `tui.tsx` desde la raíz; no hace falta declararlo.

Para pasar opciones, declara el mismo directorio en `opencode.json(c)`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "./.opencode/plugins/tts",
      "options": { "engine": "google", "rate": 2 }
    }
  ]
}
```

## Instalación como paquete

Con el paquete publicado en npm, instálalo y regístralo de forma global:

```sh
opencode plugin add opencode-tts-plugin
```

Para uso por proyecto, añádelo a `opencode.json(c)`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "opencode-tts-plugin",
      "options": { "engine": "google", "rate": 2 }
    }
  ]
}
```

Desde un tarball local, instálalo en el proyecto y apunta al directorio instalado (`plugin add` no acepta tarballs):

```sh
npm install ./opencode-tts-plugin-0.1.1.tgz
```

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["./node_modules/opencode-tts-plugin"]
}
```

Con un tarball, las opciones se configuran en `.opencode/opencode-tts.json`.

## Configuración

Además de `opencode.json`, el plugin lee un archivo de configuración. Busca primero el del proyecto y, si no existe, el global:

- Proyecto: `.opencode/opencode-tts.json`
- Global: `C:\Users\<usuario>\.config\opencode\opencode-tts.json`

```json
{
  "engine": "google",
  "rate": 2,
  "language": "es"
}
```

El plugin no crea el archivo: solo lo lee. Créalo tú si quieres cambiar los valores; si no existe, se usan los defaults. `voice` solo aplica a SAPI y `language` a Google y, en SAPI, elige la voz de ese idioma cuando `voice` está vacío.

Es JSON estricto (sin comentarios ni comas finales) y se lee solo al arrancar: reinicia la TUI después de editarlo. Las claves desconocidas se ignoran con un aviso.

Precedencia: `opencode.json` (options) > archivo del proyecto > archivo global > valores por defecto. Si existe el archivo del proyecto, se usa ese y no se mezcla con el global.

Las opciones también van en la entrada del plugin dentro de `plugins`:

| Opción | Valores | Defecto | Descripción |
| --- | --- | --- | --- |
| `engine` | `sapi` \| `google` | `google` | Motor de voz. |
| `rate` | `0.75`–`4.0` | `2` | Multiplicador de velocidad; Google se limita a `4.0`. |
| `voice` | nombre exacto o subcadena única | vacío | Voz SAPI, sin distinguir mayúsculas. Vacío usa la voz del sistema o, si hay `language`, la primera voz de ese idioma. |
| `language` | subtag primario, p. ej. `es` | idioma del sistema (subtag primario; Google rechaza `es-ES`) | Idioma del motor Google; en SAPI selecciona la primera voz de ese idioma cuando `voice` está vacío. |

Un valor inválido cae a su defecto con un aviso y no impide arrancar el TUI.

Google sin `voice` (elige por idioma):

```json
{
  "engine": "google",
  "rate": 2,
  "language": "es"
}
```

## Voces y NaturalVoiceSAPIAdapter

`/tts-voices` lista las voces SAPI instaladas y escribe una línea por voz en `%TEMP%\opencode-tts-voices.txt`, con el nombre y su culture (`Microsoft Elvira Online — es-ES`). Abre ese archivo para copiar el nombre exacto en `voice`.

Para usar las voces naturales de Windows con el motor SAPI instala [NaturalVoiceSAPIAdapter](https://github.com/gexgd0419/NaturalVoiceSAPIAdapter) como administrador, con los adaptadores x86 y x64, en una carpeta estable. No muevas ni borres la DLL después: el registro apunta a esa ruta y las voces dejan de aparecer.

Después usa el motor clásico y copia el nombre exacto:

```json
{
  "engine": "sapi",
  "rate": 1.5,
  "voice": "Microsoft Elvira Online"
}
```

Nombres habituales del adaptador: `Microsoft Elvira Online`, `Microsoft Alvaro Online`, `Microsoft Dalia Online`, `Microsoft Jorge Online`.

Límites del adaptador, que el plugin no puede arreglar:

- Las voces **Edge Online** dependen de la red y de un endpoint no oficial; pueden fallar o quedarse sin sonido sin aviso.
- Las voces locales de **Narrator** requieren paquetes MSIX antiguos que Windows puede haber retirado.
- Las voces **Azure** necesitan clave y región configuradas en el adaptador.

Con `rate: 3.0` el SAPI clásico llega a su máximo nativo (~3× según la voz); por encima de 3.0 no acelera más, y el adaptador o su backend pueden saturarse antes y cortar el audio. Google llega hasta 4.0×.

## Controles y comandos

En la barra de estado del prompt:

- `[ ▷ Play ]` reproduce el informe de la sesión activa de esta terminal, o reanuda si está pausado.
- `[ ∥ Pausa ]` pausa mientras suena.
- `[ … ]` aparece mientras arranca la reproducción; si sigue así a los 2 s, se avisa.
- `[ ■ Stop ]` detiene y reinicia la lectura desde el principio.

Al pasar el ratón por un botón activo, el texto usa el color de acento del tema.

Los mismos controles están disponibles como comandos slash, el respaldo cuando el clic no responde:

- `/tts-play`: inicia o reanuda.
- `/tts-pause`: pausa.
- `/tts-stop`: detiene.
- `/tts-voices`: lista las voces instaladas y las guarda en `%TEMP%\opencode-tts-voices.txt`.

Un informe nuevo que llega mientras suena no interrumpe la lectura; queda listo para el siguiente play. Si llega en pausa para la misma sesión, esa sesión pausada se descarta y el plugin vuelve a idle; un turno de otra sesión no interrumpe la pausa.

## Límites

- **Solo Windows.** Usa PowerShell 7 y, si no está, Windows PowerShell 5.1. No hay soporte para Linux ni macOS.
- **Motor Google no oficial.** Usa el endpoint `batchexecute` de Google Translate, que no es una API pública: `robots.txt` lo desdispone y los términos de servicio prohíben el acceso automatizado. Puede cambiar, limitar o dejar de funcionar sin aviso. El motor Google es el defecto; el SAPI offline se activa con `engine: "sapi"` y no depende de la red.
- **Tono a 2× por defecto.** El motor Google acelera con `MediaPlayer`, que sube el tono; no hay rate nativo ni ffmpeg instalado.
- **Fragmentos cortos.** Los fragmentos de menos de 2 s se reproducen a 1× aunque el rate configurado sea distinto de 1×; así la corrección de arranque de Google no se come el audio.
- **Voces SAPI clásicas.** Solo aparecen las voces SAPI instaladas. Las voces naturales de Windows 11 necesitan NaturalVoiceSAPIAdapter para exponerse como SAPI.
- **Clic no documentado.** El ratón en slots no forma parte de la API documentada de plugins; si el clic no funciona, usa los comandos slash.
- **Sin auto-play.** No lee mensajes intermedios, razonamiento ni llamadas a herramientas; solo el último mensaje del asistente con texto, y omite los bloques de código.
- **Proceso residente.** El proceso PowerShell se inicia en el primer play o al usar `/tts-voices`, y consume alrededor de 95 MB mientras está vivo.

## Licencia

MIT. Consulte [LICENSE](./LICENSE).

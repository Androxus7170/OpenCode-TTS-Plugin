# opencode-tts-plugin

Lee en voz alta el **informe** del último turno en la TUI de opencode. Windows únicamente.

- Motor offline por defecto con las voces SAPI instaladas, sin red ni binarios externos.
- Motor Google opcional para idiomas o timbres que el sistema no cubre.
- Un único rate, 1.5 por defecto, compartido por ambos motores; Google se limita a 2.0×.
- Controles en la barra de estado y comandos slash de respaldo.
- Sin auto-play: el informe solo suena al pulsar play.

## Instalación local

Copia este directorio a `.opencode/plugins/tts/` del proyecto (o a `<config>/plugins/tts/` para todos los proyectos). opencode descubre el directorio automáticamente y carga `index.ts` y `tui.tsx` desde la raíz; no hace falta declararlo.

Para pasar opciones, declara el mismo directorio en `opencode.json(c)`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "./.opencode/plugins/tts",
      "options": { "engine": "sapi", "rate": 1.5 }
    }
  ]
}
```

## Instalación como paquete

Con el paquete publicado en npm:

```sh
opencode plugin add opencode-tts-plugin
```

Desde un tarball local:

```sh
npm install ./opencode-tts-plugin-0.1.0.tgz
```

y decláralo en `opencode.json(c)`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "opencode-tts-plugin",
      "options": { "engine": "sapi", "rate": 1.5 }
    }
  ]
}
```

## Configuración

Además de `opencode.json`, el plugin lee un archivo global:

`C:\Users\<usuario>\.config\opencode\opencode-tts.json`

```json
{
  "engine": "sapi",
  "rate": 2,
  "language": "es",
  "voice": "Helena"
}
```

Crea el archivo si no existe; `voice` aplica a SAPI y `language` a Google.

Es JSON estricto (sin comentarios ni comas finales) y se lee solo al arrancar: reinicia la TUI después de editarlo. Las claves desconocidas se ignoran con un aviso.

Precedencia por clave: `opencode.json` (options) > archivo > valores por defecto.

Las opciones también van en la entrada del plugin dentro de `plugins`:

| Opción | Valores | Defecto | Descripción |
| --- | --- | --- | --- |
| `engine` | `sapi` \| `google` | `sapi` | Motor de voz. |
| `rate` | `0.75`–`3.0` | `1.5` | Multiplicador de velocidad; Google se limita a `2.0`. |
| `voice` | subcadena | vacío | Voz SAPI a usar, sin distinguir mayúsculas. Vacío usa la voz del sistema. |
| `language` | subtag primario, p. ej. `es` | idioma del sistema (subtag primario; Google rechaza `es-ES`) | Idioma del motor Google. |

Un valor inválido cae a su defecto con un aviso y no impide arrancar el TUI.

## Controles y comandos

En la barra de estado del prompt:

- `[ ▷ Play ]` reproduce el informe, o reanuda si está pausado.
- `[ ∥ Pausa ]` pausa mientras suena.
- `[ … ]` aparece mientras arranca la reproducción; si sigue así a los 2 s, se avisa.
- `[ ■ Stop ]` detiene y reinicia la lectura desde el principio.

Al pasar el ratón por un botón activo, el texto usa el color de acento del tema.

Los mismos controles están disponibles como comandos slash, el respaldo cuando el clic no responde:

- `/tts-play`: inicia o reanuda.
- `/tts-pause`: pausa.
- `/tts-stop`: detiene.

Un informe nuevo que llega mientras suena no interrumpe la lectura; queda listo para el siguiente play. Si llega en pausa, la sesión pausada se descarta y el plugin vuelve a idle.

## Límites

- **Solo Windows.** Usa PowerShell 7 y, si no está, Windows PowerShell 5.1. No hay soporte para Linux ni macOS.
- **Motor Google no oficial.** Usa el endpoint `batchexecute` de Google Translate, que no es una API pública: `robots.txt` lo desdispone y los términos de servicio prohíben el acceso automatizado. Puede cambiar, limitar o dejar de funcionar sin aviso. El motor offline es el defecto.
- **Tono a 1.5×.** El motor Google acelera con `MediaPlayer`, que sube el tono; no hay rate nativo ni ffmpeg instalado.
- **Voces SAPI clásicas.** Solo aparecen las voces SAPI instaladas. Las voces naturales de Windows 11 no son SAPI y no se pueden usar.
- **Clic no documentado.** El ratón en slots no forma parte de la API documentada de plugins; si el clic no funciona, usa los comandos slash.
- **Sin auto-play.** No lee mensajes intermedios, razonamiento ni llamadas a herramientas; solo el último mensaje del asistente con texto, y omite los bloques de código.
- **Proceso residente.** El proceso PowerShell se inicia en el primer play y consume alrededor de 95 MB mientras está vivo.

## Licencia

MIT. Consulte [LICENSE](./LICENSE).

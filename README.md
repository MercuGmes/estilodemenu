# Mercu Bot

Bot de WhatsApp hecho con [Baileys](https://github.com/WhiskeySockets/Baileys). Crea stickers (incluidos los stickers con sonido nativos de WhatsApp), tiene comandos divertidos, moderación para administradores de grupo y un comando de IA con Gemini.

> Baileys no es oficial. Usa un número secundario si puedes.

## Requisitos

- Node.js 20 o superior
- ffmpeg y ffprobe en el PATH
- Una cuenta de WhatsApp para vincular

## Instalación

Windows, Linux o Termux (Android).

```bash
git clone <URL-de-tu-repositorio>
cd mercu-bot
npm install
cp .env.example .env
```

En Termux:

```bash
pkg install nodejs ffmpeg git
```

## Configuración (.env)

Edita `.env`:

- `GEMINI_API_KEY`: clave gratuita de [AI Studio](https://aistudio.google.com/apikey). Sin ella, `!ia` avisa que no está configurada.
- `PAIRING_PHONE`: tu número con código de país, solo dígitos. Si lo rellenas, el bot te da un código de 8 dígitos en lugar de un QR.

## Primera vez: vincular el número

```bash
node index.js
```

- Con `PAIRING_PHONE` vacío: se genera `qr.png`. Escanéalo en WhatsApp > Dispositivos vinculados.
- Con `PAIRING_PHONE` puesto: aparece un código en la consola. En WhatsApp: Dispositivos vinculados > Vincular un dispositivo > Vincular con número de teléfono.

La sesión queda en `auth/`. Esa carpeta es como una contraseña: no la subas a GitHub ni la compartas.

## Dejarlo siempre encendido con PM2

```bash
npx pm2 start ecosystem.config.cjs
npx pm2 save
```

Comandos útiles: `npx pm2 logs mercu-bot`, `npx pm2 restart mercu-bot`, `npx pm2 stop mercu-bot`.

En Windows hay archivos `.bat` para esto (`estado.bat`, `logs.bat`, `reiniciar.bat`, `detener.bat`). `autoinicio.bat` sirve para una tarea programada que lo arranque al iniciar sesión.

En Termux ejecuta `termux-wake-lock` y quita la optimización de batería a la app para que no se duerma.

## Un solo bot a la vez

No ejecutes el bot con la misma sesión (`auth/`) en dos lugares a la vez: WhatsApp los ve como el mismo dispositivo y se desconectan entre sí. Si quieres tener también el bot en otro equipo, vincula ese equipo como un dispositivo nuevo (con su propia carpeta `auth/`) y enciende solo uno a la vez para que no respondan los dos.

## Comandos

Prefijo `!`.

**Stickers**
- `!sticker` (o `!s`): imagen, GIF o video (o responde a uno). Si el video tiene audio, el sticker lleva sonido.
- `!sticker1`: recorta para llenar todo el cuadrado.
- `!sticker2`: imagen completa con bordes transparentes.
- `!sonido`: responde a un audio para guardarlo 10 minutos; el siguiente `!sticker` lo usa como sonido.
- `!quitar`: descarta el audio guardado.

**Diversión**: `!dado`, `!moneda`, `!8ball`, `!elegir`, `!chiste`, `!ping`.

**IA**: `!ia pregunta` y `!iauso`. Respuestas cortas, con límites de uso diarios.

**Moderación (solo administradores del grupo; el bot también debe ser admin)**
`!expulsar`, `!promover`, `!degradar`, `!advertir` (3 advertencias = expulsión), `!perdonar`, `!advertencias`, `!cerrar`, `!abrir`, `!todos`, `!link`.

**Otros**: `!menu`.

## Memes de moderación

Cada comando de moderación manda una imagen de `assets/memes/<comando>.png`. Para cambiarla, reemplaza el archivo con el mismo nombre. Si pones varios (`promover1.png`, `promover2.png`...), el bot elige uno al azar. Revisa los derechos de las imágenes si haces público el repositorio.

## Estructura

- `index.js`: conexión y comandos de stickers.
- `soundsticker.js`: sticker con sonido nativo.
- `moderation.js`: comandos de administradores.
- `ai.js`: comando `!ia` con Gemini y contador de uso.
- `fun.js`, `menu.js`: diversión y menú.
- `assets/`: imagen del menú y memes.

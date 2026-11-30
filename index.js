import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  Browsers,
  fetchLatestBaileysVersion,
  downloadMediaMessage,
  normalizeMessageContent,
  getDevice,
} from '@whiskeysockets/baileys'
import pino from 'pino'
import QRCode from 'qrcode'
import { buildMenu } from './menu.js'
import { runFun } from './fun.js'
import { handleModeration } from './moderation.js'
import { handleAi } from './ai.js'
import {
  installStickerAudioPatch,
  makeSoundStickerFiles,
  sendSoundSticker,
  getSentMessage,
} from './soundsticker.js'

installStickerAudioPatch()
import { exec, spawn } from 'node:child_process'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { existsSync, unlinkSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Sticker, StickerTypes } from 'wa-sticker-formatter'

const MENU_IMAGE = fileURLToPath(new URL('./assets/menu-header.jpg', import.meta.url))
const MAX_CAPTION = 1020 // WhatsApp admite hasta 1024 caracteres en el pie de foto

const QR_FILE = fileURLToPath(new URL('./qr.png', import.meta.url))
let qrOpened = false

async function showQr(qr) {
  await QRCode.toFile(QR_FILE, qr, { width: 500, margin: 4 })
  console.log(`\n📱 Escanea el QR que se abrió (${QR_FILE}) con WhatsApp > Dispositivos vinculados.`)
  // Abre la imagen solo la primera vez; el archivo se actualiza si el QR se renueva
  if (!qrOpened) {
    qrOpened = true
    if (process.platform === 'win32') exec(`start "" "${QR_FILE}"`)
  }
}

function clearQr() {
  try {
    if (existsSync(QR_FILE)) unlinkSync(QR_FILE)
  } catch {}
}

const BOT_NAME = 'Mercu Bot'
const PREFIX = '!'
const MAX_VIDEO_SECONDS = 10
const SOUND_TTL_MS = 10 * 60 * 1000 // el audio guardado dura 10 minutos

const logger = pino({ level: 'warn' })

// Audio pendiente por usuario: sender -> { buffer, mimetype, ptt, expires }
const pendingSound = new Map()

const startedAt = Date.now()

// Aviso para iPhone: solo si el ID del mensaje lo identifica como iOS, y una única vez por usuario.
// Los usuarios ya avisados se guardan en un archivo para que no se repita tras reiniciar el bot.
const IOS_NOTICED_FILE = fileURLToPath(new URL('./ios-avisados.json', import.meta.url))
const iosNoticed = new Set()
try {
  if (existsSync(IOS_NOTICED_FILE)) {
    for (const id of JSON.parse(readFileSync(IOS_NOTICED_FILE, 'utf8'))) iosNoticed.add(id)
  }
} catch (err) {
  console.error('No pude leer ios-avisados.json:', err.message)
}
const IOS_NOTICE =
  '📱 *Un aviso para ti que usas iPhone*\n' +
  'Te envié un sticker con sonido, una función nueva de WhatsApp que se está activando poco a poco. ' +
  'En iPhone puede que el audio aún no se reproduzca, o que se pierda al guardar el sticker.\n\n' +
  'Si no lo escuchas, prueba actualizar WhatsApp desde la App Store.\n' +
  '_Depende de WhatsApp, no del bot. En Android sí suena._'

async function maybeNoticeIos(sock, jid, msg, sender) {
  if (getDevice(msg.key.id) !== 'ios') return
  const who = sender.split('@')[0].split(':')[0]
  if (iosNoticed.has(who)) return
  iosNoticed.add(who)
  await writeFile(IOS_NOTICED_FILE, JSON.stringify([...iosNoticed]))
  await sock.sendMessage(jid, { text: IOS_NOTICE }, { quoted: msg })
}

const SOUND_MAX_SECONDS = 10

const SOUND_HELP =
  '🔊 *Sticker con sonido*\n' +
  'Guarda este video en tu galería y luego, en WhatsApp Android Beta: Stickers → Crear (+) → elige este video.\n' +
  '_(Hoy solo funciona en Android Beta y si Meta ya activó la función en tu cuenta.)_'

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true })
    let out = ''
    let err = ''
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (err += d))
    p.on('error', reject)
    p.on('close', (code) =>
      code === 0 ? resolve(out.trim()) : reject(new Error(`${cmd} salió con ${code}: ${err.slice(-400)}`)),
    )
  })
}

async function probeDuration(file) {
  const out = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file])
  const n = parseFloat(out)
  return Number.isFinite(n) ? n : 0
}

async function hasAudioStream(file) {
  const out = await run('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', file])
  return out.includes('audio')
}

/**
 * Crea un MP4 cuadrado 512x512 (H.264 + AAC) de hasta SOUND_MAX_SECONDS.
 * - audio externo (buffer): se usa ese audio sobre la imagen/video.
 * - sin audio externo y el video trae su propio audio: se conserva ese audio.
 * - si no hay ningún audio: devuelve null.
 */
async function makeSoundMp4({ visual, visualIsVideo, audio }) {
  const dir = await mkdtemp(join(tmpdir(), 'mercu-'))
  try {
    const vFile = join(dir, visualIsVideo ? 'visual.mp4' : 'visual.jpg')
    const aFile = join(dir, 'audio.bin')
    const outFile = join(dir, 'out.mp4')
    await writeFile(vFile, visual)

    let duration
    if (audio) {
      await writeFile(aFile, audio)
      duration = Math.min((await probeDuration(aFile)) || SOUND_MAX_SECONDS, SOUND_MAX_SECONDS)
    } else {
      if (!visualIsVideo || !(await hasAudioStream(vFile))) return null
      duration = Math.min((await probeDuration(vFile)) || SOUND_MAX_SECONDS, SOUND_MAX_SECONDS)
    }

    const vf = 'scale=512:512:force_original_aspect_ratio=increase,crop=512:512,fps=30,format=yuv420p'
    const args = ['-y', '-loglevel', 'error']
    if (audio) {
      args.push(...(visualIsVideo ? ['-stream_loop', '-1'] : ['-loop', '1']), '-i', vFile, '-i', aFile)
      args.push('-map', '0:v:0', '-map', '1:a:0')
    } else {
      args.push('-i', vFile, '-map', '0:v:0', '-map', '0:a:0')
    }
    args.push(
      '-t', String(duration),
      '-vf', vf,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-maxrate', '900k', '-bufsize', '1800k',
      '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '1',
      '-movflags', '+faststart',
      outFile,
    )
    await run('ffmpeg', args)
    return await readFile(outFile)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

function getText(content) {
  return (
    content?.conversation ||
    content?.extendedTextMessage?.text ||
    content?.imageMessage?.caption ||
    content?.videoMessage?.caption ||
    ''
  ).trim()
}

async function makeSticker(buffer, isVideo, fill = false) {
  const sticker = new Sticker(buffer, {
    pack: BOT_NAME,
    author: BOT_NAME,
    type: fill ? StickerTypes.CROPPED : StickerTypes.FULL,
    quality: isVideo ? 30 : 60,
  })
  return sticker.toBuffer()
}

async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState('./auth')
  const { version } = await fetchLatestBaileysVersion()

  const sock = makeWASocket({
    version,
    auth: state,
    logger,
    browser: Browsers.ubuntu('Chrome'),
    syncFullHistory: false,
    getMessage: getSentMessage,
  })

  sock.ev.on('creds.update', saveCreds)

  // Vinculación por código (útil en Linux/Termux, donde no se puede abrir la imagen del QR):
  // pon PAIRING_PHONE=521234567890 (con código de país, solo dígitos) en el archivo .env.
  const pairingPhone = (process.env.PAIRING_PHONE || '').replace(/\D/g, '')
  let pairingRequested = false

  sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
    if (qr && pairingPhone && !state.creds.registered) {
      if (!pairingRequested) {
        pairingRequested = true
        sock
          .requestPairingCode(pairingPhone)
          .then((code) => {
            const pretty = code.match(/.{1,4}/g)?.join('-') || code
            console.log(`\n🔑 Código de vinculación: ${pretty}`)
            console.log('En WhatsApp: Dispositivos vinculados > Vincular un dispositivo > Vincular con número de teléfono.')
          })
          .catch((e) => {
            pairingRequested = false
            console.error('No pude pedir el código de vinculación:', e.message)
          })
      }
    } else if (qr) {
      showQr(qr).catch((e) => console.error('No pude generar el QR:', e))
    }
    if (connection === 'open') {
      clearQr()
      console.log(`✅ ${BOT_NAME} conectado.`)
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode
      if (code === DisconnectReason.loggedOut) {
        console.log('❌ Sesión cerrada. Borra la carpeta "auth" y vuelve a iniciar para escanear otro QR.')
        process.exit(1)
      }
      console.log(`Conexión cerrada (código ${code}: ${lastDisconnect?.error?.message}). Reconectando...`)
      setTimeout(startBot, 3000)
    }
  })

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return
    for (const msg of messages) {
      try {
        await handleMessage(sock, msg)
      } catch (err) {
        console.error('Error procesando mensaje:', err)
        try {
          await sock.sendMessage(msg.key.remoteJid, { text: '⚠️ Algo salió mal procesando eso.' }, { quoted: msg })
        } catch {}
      }
    }
  })
}

async function handleMessage(sock, msg) {
  if (!msg.message || msg.key.fromMe) return
  const jid = msg.key.remoteJid
  if (jid === 'status@broadcast') return

  const sender = msg.key.participant || jid
  const content = normalizeMessageContent(msg.message)
  const text = getText(content)
  if (!text.startsWith(PREFIX)) return

  const [rawCommand, ...rest] = text.slice(PREFIX.length).trim().split(/\s+/)
  const command = (rawCommand || '').toLowerCase()
  const args = rest.join(' ').trim()
  const ctx =
    content?.extendedTextMessage?.contextInfo ||
    content?.imageMessage?.contextInfo ||
    content?.videoMessage?.contextInfo

  // Mensaje citado (si el usuario respondió a otro mensaje)
  const quotedContent = ctx?.quotedMessage ? normalizeMessageContent(ctx.quotedMessage) : null
  const quotedMsg = quotedContent
    ? {
        key: { remoteJid: jid, id: ctx.stanzaId, participant: ctx.participant },
        message: ctx.quotedMessage,
      }
    : null

  const download = (m) =>
    downloadMediaMessage(m, 'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage })

  // IA (Gemini) con límites de uso
  const quotedText = quotedContent ? getText(quotedContent) : ''
  if (await handleAi(sock, msg, { jid, sender, command, args, quotedText })) return

  // Moderación de grupos (solo administradores)
  if (await handleModeration(sock, msg, { jid, command, args, ctx })) return

  switch (command) {
    case 'menu':
    case 'help':
    case 'ayuda': {
      const menuText = buildMenu({
        prefix: PREFIX,
        userName: msg.pushName,
        uptimeMs: Date.now() - startedAt,
        maxVideoSeconds: MAX_VIDEO_SECONDS,
      })
      // Imagen de cabecera; si no existe o el texto no cabe como pie de foto, se manda aparte.
      const header = existsSync(MENU_IMAGE) ? await readFile(MENU_IMAGE) : null
      if (header && menuText.length <= MAX_CAPTION) {
        await sock.sendMessage(jid, { image: header, caption: menuText }, { quoted: msg })
      } else {
        if (header) await sock.sendMessage(jid, { image: header }, { quoted: msg })
        await sock.sendMessage(jid, { text: menuText }, header ? undefined : { quoted: msg })
      }
      return
    }

    case 'aaudio':
    case 'mp3': {
      // Saca el audio de un video (propio o citado) y lo manda como nota de voz
      const vid = content?.videoMessage ? msg : quotedContent?.videoMessage ? quotedMsg : null
      if (!vid) {
        await sock.sendMessage(jid, { text: `Responde a un video con ${PREFIX}aaudio.` }, { quoted: msg })
        return
      }
      const dir = await mkdtemp(join(tmpdir(), 'aaudio-'))
      try {
        const input = join(dir, 'in.mp4')
        const output = join(dir, 'out.ogg')
        await writeFile(input, await download(vid))
        if (!(await hasAudioStream(input))) {
          await sock.sendMessage(jid, { text: '🔇 Ese video no tiene audio.' }, { quoted: msg })
          return
        }
        await run('ffmpeg', ['-y', '-i', input, '-vn', '-t', '300', '-c:a', 'libopus', '-b:a', '48k', '-ac', '1', output])
        await sock.sendMessage(
          jid,
          { audio: await readFile(output), mimetype: 'audio/ogg; codecs=opus', ptt: true },
          { quoted: msg },
        )
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
      return
    }

    case 'quitar':
      pendingSound.delete(sender)
      await sock.sendMessage(jid, { text: '🗑️ Sonido descartado.' }, { quoted: msg })
      return

    case 'sonido': {
      const audio = quotedContent?.audioMessage
      if (!audio) {
        await sock.sendMessage(jid, { text: `Responde a un audio o nota de voz con ${PREFIX}sonido.` }, { quoted: msg })
        return
      }
      const buffer = await download(quotedMsg)
      pendingSound.set(sender, {
        buffer,
        mimetype: audio.mimetype || 'audio/ogg; codecs=opus',
        ptt: !!audio.ptt,
        expires: Date.now() + SOUND_TTL_MS,
      })
      await sock.sendMessage(
        jid,
        { text: `🔊 Sonido guardado. Ahora envía una imagen o video con ${PREFIX}sticker.` },
        { quoted: msg },
      )
      return
    }

    case 'sticker':
    case 's':
    case 'sticker1':
    case 's1':
    case 'sticker2':
    case 's2': {
      // 1 = rellena todo el cuadrado (recorta); 2 y sin número = imagen entera con bordes transparentes
      const fill = command === 'sticker1' || command === 's1'
      // El medio puede venir en el propio mensaje o en el mensaje citado
      let source = null
      let media = null
      if (content?.imageMessage || content?.videoMessage) {
        source = msg
        media = content.imageMessage || content.videoMessage
      } else if (quotedContent?.imageMessage || quotedContent?.videoMessage) {
        source = quotedMsg
        media = quotedContent.imageMessage || quotedContent.videoMessage
      }

      if (!media) {
        await sock.sendMessage(
          jid,
          { text: `Envía una imagen/video con ${PREFIX}sticker, o responde a una con ese comando.` },
          { quoted: msg },
        )
        return
      }

      const isVideo = !!(source === msg ? content.videoMessage : quotedContent.videoMessage)
      if (isVideo && (media.seconds || 0) > MAX_VIDEO_SECONDS) {
        await sock.sendMessage(
          jid,
          { text: `El video dura ${media.seconds}s. Máximo ${MAX_VIDEO_SECONDS}s.` },
          { quoted: msg },
        )
        return
      }

      const buffer = await download(source)

      let sound = pendingSound.get(sender)
      if (sound) pendingSound.delete(sender)
      if (sound && sound.expires <= Date.now()) sound = null

      // 1) Sticker con sonido nativo (audio incrustado en el sticker)
      let nativeError = null
      try {
        const files = await makeSoundStickerFiles({
          visual: buffer,
          visualIsVideo: isVideo,
          audio: sound?.buffer ?? null,
          fill,
        })
        if (files) {
          await sendSoundSticker(sock, jid, { ...files, quoted: msg })
          await maybeNoticeIos(sock, jid, msg, sender).catch(() => {})
          return
        }
      } catch (err) {
        nativeError = err
        console.error('Error enviando sticker con sonido:', err)
      }

      // 2) Sin audio disponible, o falló lo anterior: sticker normal
      const webp = await makeSticker(buffer, isVideo, fill)
      await sock.sendMessage(jid, { sticker: webp }, { quoted: msg })

      // Si falló el sticker con sonido, se manda el MP4 como respaldo manual
      if (nativeError) {
        try {
          const mp4 = await makeSoundMp4({ visual: buffer, visualIsVideo: isVideo, audio: sound?.buffer ?? null })
          if (mp4) await sock.sendMessage(jid, { video: mp4, mimetype: 'video/mp4', caption: SOUND_HELP })
        } catch (err) {
          console.error('Error creando MP4 con sonido:', err.message)
        }
        await sock.sendMessage(jid, {
          text: '⚠️ No pude crear el sticker con sonido; te dejé el sticker normal y, si fue posible, un MP4 de respaldo.',
        })
      }
      return
    }

    default: {
      const reply = runFun(command, args, { startedAt })
      if (reply) await sock.sendMessage(jid, { text: reply }, { quoted: msg })
      return
    }
  }
}

startBot().catch((err) => {
  console.error('Error fatal:', err)
  process.exit(1)
})

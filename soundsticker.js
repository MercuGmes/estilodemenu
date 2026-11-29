// Stickers con sonido nativos de WhatsApp.
//
// Un sticker con sonido es un StickerMessage normal que lleva un AudioMessage completo en el
// campo protobuf 26. Baileys no conoce ese campo, así que se parchea StickerMessage.encode para
// añadirlo justo después de los campos conocidos, solo para el sticker registrado (por su hash).

import { spawn } from 'node:child_process'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { prepareWAMessageMedia, generateWAMessageFromContent, proto } from '@whiskeysockets/baileys'

const STICKER_SIZE = 512
const MAX_STICKER_BYTES = 480 * 1024 // límite de WhatsApp: 500 KB, con margen
export const SOUND_MAX_SECONDS = 10
const AUDIO_MIMETYPE = 'audio/ogg; codecs=opus'
const STICKER_AUDIO_TAG = (26 << 3) | 2 // campo 26, tipo length-delimited
const AUDIO_TTL_MS = 60 * 60 * 1000 // WhatsApp puede pedir reenvíos: el audio debe seguir disponible

// ---------------------------------------------------------------- utilidades de proceso

function run(cmd, args, { buffer = false } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true })
    const out = []
    let err = ''
    p.stdout.on('data', (d) => out.push(d))
    p.stderr.on('data', (d) => (err += d))
    p.on('error', reject)
    p.on('close', (code) => {
      if (code !== 0) return reject(new Error(`${cmd} salió con ${code}: ${err.slice(-400)}`))
      const all = Buffer.concat(out)
      resolve(buffer ? all : all.toString().trim())
    })
  })
}

async function probeDuration(file) {
  const n = parseFloat(await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]))
  return Number.isFinite(n) ? n : 0
}

async function hasAudioStream(file) {
  const out = await run('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', file])
  return out.includes('audio')
}

// ---------------------------------------------------------------- WebP animado

// fill=false: el video entero, con bordes transparentes. fill=true: recorta para llenar todo el cuadrado.
function stickerFilter(fps, fill = false) {
  if (fill) {
    return `fps=${fps},scale=${STICKER_SIZE}:${STICKER_SIZE}:force_original_aspect_ratio=increase,crop=${STICKER_SIZE}:${STICKER_SIZE},format=rgba`
  }
  return (
    `fps=${fps},scale=${STICKER_SIZE}:${STICKER_SIZE}:force_original_aspect_ratio=decrease,` +
    `format=rgba,pad=${STICKER_SIZE}:${STICKER_SIZE}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`
  )
}

// Ajustes de más a menos pesados; se usa el primero que quepa en el límite de tamaño.
const SETTINGS = [
  { fps: 15, quality: 50 },
  { fps: 12, quality: 40 },
  { fps: 10, quality: 35 },
  { fps: 10, quality: 25 },
  { fps: 8, quality: 25 },
  { fps: 8, quality: 18 },
  { fps: 6, quality: 15 },
  { fps: 5, quality: 12 },
  { fps: 5, quality: 6 },
]

/** Suma de la duración (ms) de los fotogramas de un WebP animado, en segundos. */
export function webpDuration(buf) {
  if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return 0
  let pos = 12
  let totalMs = 0
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4)
    const size = buf.readUInt32LE(pos + 4)
    if (id === 'ANMF') totalMs += buf.readUIntLE(pos + 8 + 12, 3)
    pos += 8 + size + (size % 2)
  }
  return totalMs / 1000
}

async function encodeWebp({ vFile, visualIsVideo, loop, duration, out, fill }) {
  for (const { fps, quality } of SETTINGS) {
    const args = ['-y', '-loglevel', 'error']
    if (loop) args.push(...(visualIsVideo ? ['-stream_loop', '-1'] : ['-loop', '1']))
    args.push(
      '-i', vFile,
      '-t', duration.toFixed(3),
      '-an', '-c:v', 'libwebp', '-lossless', '0', '-q:v', String(quality),
      '-compression_level', '4',
      '-vf', stickerFilter(fps, fill),
      '-loop', '0',
      out,
    )
    await run('ffmpeg', args)
    const buf = await readFile(out)
    if (buf.length <= MAX_STICKER_BYTES) return buf
  }
  throw new Error('No pude reducir el sticker a menos de 500 KB. Prueba con un video más corto.')
}

// ---------------------------------------------------------------- audio Ogg/Opus + waveform

async function encodeAudio({ source, seconds, dir }) {
  const sec = seconds.toFixed(3)
  const wav = join(dir, 'audio.wav')
  const ogg = join(dir, 'audio.ogg')
  await run('ffmpeg', [
    '-y', '-loglevel', 'error', '-i', source, '-vn', '-map', '0:a:0',
    '-af', `aresample=48000:first_pts=0,apad=whole_dur=${sec}`,
    '-ac', '1', '-c:a', 'pcm_s16le', '-t', sec, wav,
  ])
  await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', wav, '-c:a', 'libopus', '-b:a', '32k', '-map_metadata', '-1', ogg])
  return readFile(ogg)
}

async function computeWaveform(oggFile, bars = 64) {
  const pcm = await run('ffmpeg', ['-loglevel', 'error', '-i', oggFile, '-vn', '-f', 's16le', '-ac', '1', '-ar', '8000', '-'], { buffer: true })
  const samples = Math.floor(pcm.length / 2)
  const levels = new Array(bars).fill(0)
  if (samples === 0) return Uint8Array.from(levels)
  const perBar = Math.max(1, Math.floor(samples / bars))
  for (let b = 0; b < bars; b++) {
    const from = b * perBar
    const to = Math.min(samples, from + perBar)
    let sum = 0
    for (let i = from; i < to; i++) sum += Math.abs(pcm.readInt16LE(i * 2))
    levels[b] = to > from ? sum / (to - from) : 0
  }
  const peak = Math.max(...levels) || 1
  return Uint8Array.from(levels.map((v) => Math.round((v / peak) * 100)))
}

/**
 * Prepara el WebP animado y el audio Opus de un sticker con sonido.
 * - audio externo: se usa sobre la imagen/video.
 * - sin audio externo: se usa el audio del propio video.
 * Devuelve null si no hay ningún audio disponible.
 */
export async function makeSoundStickerFiles({ visual, visualIsVideo, audio, fill = false }) {
  const dir = await mkdtemp(join(tmpdir(), 'mercu-ss-'))
  try {
    const vFile = join(dir, visualIsVideo ? 'visual.mp4' : 'visual.jpg')
    const aFile = join(dir, 'external.bin')
    await writeFile(vFile, visual)

    let audioSource
    let duration
    let loop
    if (audio) {
      await writeFile(aFile, audio)
      audioSource = aFile
      duration = Math.min((await probeDuration(aFile)) || SOUND_MAX_SECONDS, SOUND_MAX_SECONDS)
      loop = true
    } else {
      if (!visualIsVideo || !(await hasAudioStream(vFile))) return null
      audioSource = vFile
      duration = Math.min((await probeDuration(vFile)) || SOUND_MAX_SECONDS, SOUND_MAX_SECONDS)
      loop = false
    }
    duration = Math.max(duration, 0.5)

    const webp = await encodeWebp({ vFile, visualIsVideo, loop, duration, out: join(dir, 'sticker.webp'), fill })

    // El audio debe durar exactamente lo mismo que la animación, o se desfasa al repetirse.
    const animation = webpDuration(webp) || duration
    const ogg = await encodeAudio({ source: audioSource, seconds: animation, dir })
    await writeFile(join(dir, 'final.ogg'), ogg)
    const waveform = await computeWaveform(join(dir, 'final.ogg'))

    return { webp, ogg, waveform, seconds: Math.max(1, Math.round(animation)) }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------- parche de codificación

const pendingAudio = new Map() // base64(fileSha256) -> { bytes, expires }
const keyOf = (sha) => Buffer.from(sha).toString('base64')

function attachAudio(fileSha256, audioBytes) {
  const now = Date.now()
  for (const [k, v] of pendingAudio) if (v.expires < now) pendingAudio.delete(k)
  pendingAudio.set(keyOf(fileSha256), { bytes: audioBytes, expires: now + AUDIO_TTL_MS })
}

const PATCHED = Symbol.for('mercu-bot.sticker-audio-patch')

export function installStickerAudioPatch() {
  const Sticker = proto.Message.StickerMessage
  if (Sticker.encode[PATCHED]) return
  const original = Sticker.encode
  const patched = function (message, writer) {
    const result = original.call(this, message, writer)
    try {
      if (message?.fileSha256) {
        const entry = pendingAudio.get(keyOf(message.fileSha256))
        if (entry && entry.expires > Date.now()) result.uint32(STICKER_AUDIO_TAG).bytes(entry.bytes)
      }
    } catch (err) {
      console.error('No pude incrustar el audio en el sticker:', err.message)
    }
    return result
  }
  patched[PATCHED] = true
  Sticker.encode = patched
}

// ---------------------------------------------------------------- reenvíos (WhatsApp puede pedirlos)

const sentMessages = new Map()

/** Para la opción getMessage de makeWASocket: devuelve un mensaje enviado si WhatsApp pide reenviarlo. */
export async function getSentMessage(key) {
  return sentMessages.get(key.id)
}

function rememberSent(id, message) {
  sentMessages.set(id, message)
  if (sentMessages.size > 200) sentMessages.delete(sentMessages.keys().next().value)
}

// ---------------------------------------------------------------- envío

function ownJidFor(sock, chatJid) {
  const me = sock.user || {}
  return chatJid.endsWith('@lid') && me.lid ? me.lid : me.id
}

export async function sendSoundSticker(sock, jid, { webp, ogg, waveform, seconds, quoted }) {
  const uploadedAudio = await prepareWAMessageMedia(
    { audio: ogg, mimetype: AUDIO_MIMETYPE, seconds },
    { upload: sock.waUploadToServer },
  )
  const uploadedSticker = await prepareWAMessageMedia(
    { sticker: webp, isAnimated: true },
    { upload: sock.waUploadToServer },
  )

  const a = uploadedAudio.audioMessage
  const audioBytes = proto.Message.AudioMessage.encode(
    proto.Message.AudioMessage.create({
      url: a.url,
      mimetype: AUDIO_MIMETYPE,
      fileSha256: a.fileSha256,
      fileLength: a.fileLength,
      seconds,
      ptt: true,
      mediaKey: a.mediaKey,
      fileEncSha256: a.fileEncSha256,
      directPath: a.directPath,
      mediaKeyTimestamp: a.mediaKeyTimestamp || Math.floor(Date.now() / 1000),
      waveform,
    }),
  ).finish()

  const sticker = uploadedSticker.stickerMessage
  sticker.isAnimated = true
  sticker.width = STICKER_SIZE
  sticker.height = STICKER_SIZE

  attachAudio(sticker.fileSha256, audioBytes)
  const message = generateWAMessageFromContent(jid, { stickerMessage: sticker }, { quoted, userJid: ownJidFor(sock, jid) })

  // Comprobación local: el audio realmente va dentro del mensaje codificado.
  const encoded = Buffer.from(proto.Message.encode(message.message).finish())
  if (!encoded.includes(Buffer.from(audioBytes))) {
    throw new Error('El audio no quedó incrustado en el sticker (¿cambió el esquema de Baileys?).')
  }

  rememberSent(message.key.id, message.message)
  await sock.relayMessage(jid, message.message, { messageId: message.key.id })
}

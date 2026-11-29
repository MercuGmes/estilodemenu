// Comando !ia con la API gratuita de Google Gemini, con contador de usos y límites.
// La clave va en el archivo .env (GEMINI_API_KEY=...). Nunca se escribe en el código.

import { existsSync, readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

try {
  process.loadEnvFile(fileURLToPath(new URL('./.env', import.meta.url)))
} catch {}

const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d)

const MODEL = process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite' // modelo "lite": el más ligero y económico
// Límites propios, por debajo de lo que Google da gratis, para no quedarse sin cupo.
const DAILY_LIMIT = num(process.env.IA_DAILY_LIMIT, 500) // preguntas al día entre todos
const USER_HOURLY = num(process.env.IA_USER_HOURLY, 8) // por persona y hora
const USER_DAILY = num(process.env.IA_USER_DAILY, 25) // por persona y día
const WARN_AT = 0.8 // avisa cuando se usa el 80 % del límite diario
const MAX_QUESTION = 800 // caracteres de la pregunta (menos entrada = menos consumo)
const MAX_ANSWER = 900 // caracteres de la respuesta
const MAX_OUTPUT_TOKENS = 300 // tope de lo que puede generar el modelo

const USAGE_FILE = fileURLToPath(new URL('./ia-uso.json', import.meta.url))
const SYSTEM_PROMPT =
  'Eres Mercu Bot, un bot de WhatsApp. Responde en español, directo y muy breve: solo lo necesario, ' +
  'máximo 2 o 3 frases (unos 400 caracteres). Sin introducciones, sin despedidas ni preguntas al final. ' +
  'Texto plano o formato de WhatsApp (*negrita*), sin listas largas, tablas ni encabezados. ' +
  'Si no sabes algo, dilo en una frase en vez de inventar.'

// ---------------------------------------------------------------- uso diario (se guarda en archivo)

const today = () => new Date().toLocaleDateString('en-CA') // AAAA-MM-DD, hora local
let usage = { date: today(), total: 0, users: {} }
try {
  if (existsSync(USAGE_FILE)) {
    const saved = JSON.parse(readFileSync(USAGE_FILE, 'utf8'))
    if (saved.date === today()) usage = saved
  }
} catch {}

const hourly = new Map() // usuario -> marcas de tiempo de la última hora

function rollDay() {
  if (usage.date !== today()) usage = { date: today(), total: 0, users: {} }
}

const save = () => writeFile(USAGE_FILE, JSON.stringify(usage)).catch(() => {})
const whoOf = (jid) => (jid || '').split('@')[0].split(':')[0]

function recentCalls(who) {
  const cutoff = Date.now() - 60 * 60 * 1000
  const list = (hourly.get(who) || []).filter((t) => t > cutoff)
  hourly.set(who, list)
  return list
}

function minutesUntilFree(list) {
  return Math.max(1, Math.ceil((list[0] + 60 * 60 * 1000 - Date.now()) / 60000))
}

function usageLine(who) {
  const left = Math.max(0, USER_HOURLY - recentCalls(who).length)
  return `📊 Uso de hoy: ${usage.total}/${DAILY_LIMIT} · Te quedan ${left} esta hora y ${Math.max(0, USER_DAILY - (usage.users[who] || 0))} hoy`
}

// ---------------------------------------------------------------- llamada a Gemini

async function askGemini(question) {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: question }] }],
      generationConfig: { maxOutputTokens: MAX_OUTPUT_TOKENS, temperature: 0.6 },
    }),
    signal: AbortSignal.timeout(45000),
  })
  if (!res.ok) {
    const err = new Error(`Gemini respondió ${res.status}`)
    err.status = res.status
    try {
      err.detail = (await res.json())?.error?.message
    } catch {}
    throw err
  }
  const data = await res.json()
  const parts = data?.candidates?.[0]?.content?.parts || []
  const text = parts.filter((p) => !p.thought).map((p) => p.text || '').join('').trim()
  if (!text) throw new Error(data?.promptFeedback?.blockReason ? 'bloqueado' : 'respuesta vacía')
  return text
}

// ---------------------------------------------------------------- comandos

export const AI_COMMANDS = new Set(['ia', 'iauso'])

export async function handleAi(sock, msg, { jid, sender, command, args, quotedText }) {
  if (!AI_COMMANDS.has(command)) return false
  const reply = (text) => sock.sendMessage(jid, { text }, { quoted: msg })
  rollDay()
  const who = whoOf(sender)

  if (command === 'iauso') {
    const pct = Math.round((usage.total / DAILY_LIMIT) * 100)
    await reply(
      '📊 *Uso de la IA*\n' +
        `Hoy se han hecho ${usage.total} de ${DAILY_LIMIT} preguntas (${pct} %).\n` +
        `Tú has hecho ${usage.users[who] || 0} de ${USER_DAILY} hoy.\n` +
        `Límite por persona: ${USER_HOURLY} por hora.\n\n` +
        '_El contador vuelve a cero cada día. Es un límite del bot para no agotar el cupo gratis de Google._',
    )
    return true
  }

  if (!process.env.GEMINI_API_KEY) {
    await reply('🤖 La IA todavía no está configurada. Falta la clave de Gemini en el archivo .env del bot.')
    return true
  }

  let question = args
  if (quotedText) question = question ? `${question}\n\nContexto (mensaje citado):\n${quotedText}` : quotedText
  question = (question || '').trim()
  if (!question) {
    await reply('Escribe tu pregunta después del comando, por ejemplo: *!ia ¿por qué el cielo es azul?*')
    return true
  }
  if (question.length > MAX_QUESTION) {
    await reply(`Tu pregunta es muy larga (máximo ${MAX_QUESTION} caracteres).`)
    return true
  }

  if (usage.total >= DAILY_LIMIT) {
    await reply(
      `⛔ La IA llegó a su límite de hoy (${usage.total}/${DAILY_LIMIT} preguntas). Vuelve mañana.\n` +
        '_El cupo gratis de Google es limitado y se reinicia cada día._',
    )
    return true
  }
  const mine = recentCalls(who)
  if (mine.length >= USER_HOURLY) {
    await reply(`⏳ Hiciste ${USER_HOURLY} preguntas en la última hora. Puedes volver a preguntar en unos ${minutesUntilFree(mine)} min.`)
    return true
  }
  if ((usage.users[who] || 0) >= USER_DAILY) {
    await reply(`⏳ Llegaste a tus ${USER_DAILY} preguntas de hoy. Mañana puedes seguir.`)
    return true
  }

  // Se cuenta antes de llamar: Google también gasta cupo aunque la respuesta falle.
  usage.total += 1
  usage.users[who] = (usage.users[who] || 0) + 1
  mine.push(Date.now())
  save()

  try {
    await sock.sendPresenceUpdate('composing', jid).catch(() => {})
    let answer = await askGemini(question)
    if (answer.length > MAX_ANSWER) answer = answer.slice(0, MAX_ANSWER).trimEnd() + '…'

    let footer = usageLine(who)
    if (usage.total >= DAILY_LIMIT * WARN_AT) {
      footer += `\n⚠️ Quedan pocas preguntas hoy para todo el grupo (${DAILY_LIMIT - usage.total}).`
    }
    footer += '\n_La IA puede equivocarse. No envíes datos personales._'
    await reply(`${answer}\n\n${footer}`)
  } catch (err) {
    console.error('Error con Gemini:', err.status || '', err.detail || err.message)
    if (err.status === 429) {
      await reply('😴 Google me limitó por ahora (demasiadas preguntas a la vez o cupo agotado). Prueba de nuevo en un rato.')
    } else if (err.status === 400 || err.status === 403) {
      await reply('⚠️ Hay un problema con la clave de la IA. Avisa al dueño del bot.')
    } else if (err.message === 'bloqueado') {
      await reply('🙈 No puedo responder a eso. Prueba con otra pregunta.')
    } else {
      await reply('⚠️ La IA no respondió. Intenta de nuevo en un momento.')
    }
  }
  return true
}

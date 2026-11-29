// Comandos de moderación de grupos. Solo los pueden usar administradores del grupo.
// handleModeration devuelve true si el comando era de moderación (lo haya podido ejecutar o no).

import { readFile } from 'node:fs/promises'
import { existsSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const MAX_WARNS = 3
const MEMES_DIR = fileURLToPath(new URL('./assets/memes/', import.meta.url))

// Si existe assets/memes/<comando>.(png|jpg|jpeg|webp) se manda como imagen con el texto de pie.
// Para cambiar un meme basta con reemplazar ese archivo.
// Si hay varios (promover1.png, promover2.png, ...) se elige uno al azar.
async function memeFor(name) {
  if (!existsSync(MEMES_DIR)) return null
  const re = new RegExp(`^${name}\\d*\\.(png|jpe?g|webp)$`, 'i')
  const files = readdirSync(MEMES_DIR).filter((f) => re.test(f))
  if (!files.length) return null
  return readFile(MEMES_DIR + files[Math.floor(Math.random() * files.length)])
}
const warns = new Map() // "grupo|usuario" -> cantidad

export const MOD_COMMANDS = new Set([
  'expulsar', 'kick', 'promover', 'degradar', 'cerrar', 'abrir',
  'todos', 'tagall', 'link', 'advertir', 'warn', 'perdonar', 'advertencias',
])

// Un participante puede aparecer con varios ids (número o LID): se comparan todos.
const idsOf = (p) => [p.id, p.lid, p.phoneNumber].filter(Boolean)
const bare = (jid) => (jid || '').split('@')[0].split(':')[0]

function sameUser(a, b) {
  const setB = new Set(b.map(bare))
  return a.some((x) => setB.has(bare(x)))
}

function findParticipant(meta, jids) {
  return meta.participants.find((p) => sameUser(jids, idsOf(p)))
}

const isAdmin = (p) => p?.admin === 'admin' || p?.admin === 'superadmin'

export async function handleModeration(sock, msg, { jid, command, args, ctx }) {
  if (!MOD_COMMANDS.has(command)) return false

  const reply = (text, extra = {}) => sock.sendMessage(jid, { text, ...extra }, { quoted: msg })
  // Igual que reply, pero con el meme del comando si existe
  const meme = async (name, text, extra = {}) => {
    const image = await memeFor(name)
    if (!image) return reply(text, extra)
    return sock.sendMessage(jid, { image, caption: text, ...extra }, { quoted: msg })
  }

  if (!jid.endsWith('@g.us')) {
    await reply('Los comandos de moderación solo funcionan en grupos.')
    return true
  }

  const meta = await sock.groupMetadata(jid)
  const senderIds = [msg.key.participant, msg.key.participantAlt].filter(Boolean)
  const me = sock.user || {}
  const botIds = [me.id, me.lid].filter(Boolean)

  const senderP = findParticipant(meta, senderIds)
  if (!isAdmin(senderP)) {
    await reply('🚫 Solo los administradores del grupo pueden usar este comando.')
    return true
  }
  const botP = findParticipant(meta, botIds)
  const needsBotAdmin = command !== 'todos' && command !== 'tagall' && command !== 'advertencias'
  if (needsBotAdmin && !isAdmin(botP)) {
    await reply('⚠️ Necesito ser administrador del grupo para hacer eso.')
    return true
  }

  // Objetivo: menciones (@usuario) o el autor del mensaje citado
  const mentioned = ctx?.mentionedJid || []
  const targetJids = mentioned.length ? mentioned : ctx?.participant ? [ctx.participant] : []
  const needTarget = async () => {
    if (targetJids.length) return true
    await reply(`Menciona a alguien (@usuario) o responde a su mensaje con *!${command}*.`)
    return false
  }
  const label = (j) => `@${bare(j)}`

  switch (command) {
    case 'expulsar':
    case 'kick': {
      if (!(await needTarget())) return true
      const ok = []
      for (const j of targetJids) {
        const p = findParticipant(meta, [j])
        if (sameUser([j], botIds)) continue
        if (p?.admin === 'superadmin') {
          await reply('No puedo expulsar al creador del grupo.')
          continue
        }
        if (isAdmin(p)) {
          await reply(`${label(j)} es administrador; quítale el rol con !degradar primero.`, { mentions: [j] })
          continue
        }
        ok.push(p?.id || j)
      }
      if (ok.length) {
        await sock.groupParticipantsUpdate(jid, ok, 'remove')
        await meme('expulsar', `👢 ${ok.map(label).join(', ')} fue${ok.length > 1 ? 'ron' : ''} expulsado${ok.length > 1 ? 's' : ''}. Vete a la vrga. 🖕`, { mentions: ok })
      }
      return true
    }

    case 'promover': {
      if (!(await needTarget())) return true
      const ids = targetJids.map((j) => findParticipant(meta, [j])?.id || j)
      await sock.groupParticipantsUpdate(jid, ids, 'promote')
      await meme('promover', `⭐ ${ids.map(label).join(', ')} ahora ${ids.length > 1 ? 'son administradores' : 'es administrador'}. Cagaste, ahora es admin. 👑`, { mentions: ids })
      return true
    }

    case 'degradar': {
      if (!(await needTarget())) return true
      const ids = []
      for (const j of targetJids) {
        const p = findParticipant(meta, [j])
        if (p?.admin === 'superadmin') {
          await reply('No puedo quitarle el rol al creador del grupo.')
          continue
        }
        ids.push(p?.id || j)
      }
      if (ids.length) {
        await sock.groupParticipantsUpdate(jid, ids, 'demote')
        await meme('degradar', `⬇️ ${ids.map(label).join(', ')} ya no ${ids.length > 1 ? 'son administradores' : 'es administrador'}. F.`, { mentions: ids })
      }
      return true
    }

    case 'cerrar':
      await sock.groupSettingUpdate(jid, 'announcement')
      await meme('cerrar', '🔒 Vamos cerrando el papoi. Solo los administradores pueden escribir.')
      return true

    case 'abrir':
      await sock.groupSettingUpdate(jid, 'not_announcement')
      await meme('abrir', '🔓 Grupo abierto: todos pueden escribir. Hoy no voy a caer en ragebait. Ommmm 🧘')
      return true

    case 'todos':
    case 'tagall': {
      const ids = meta.participants.map((p) => p.id)
      const header = args ? `📢 *${args}*` : '📢 *Atención a todos*'
      const list = ids.map((j) => `• ${label(j)}`).join('\n')
      await reply(`${header}\n\n${list}`, { mentions: ids })
      return true
    }

    case 'link': {
      const code = await sock.groupInviteCode(jid)
      await reply(`🔗 https://chat.whatsapp.com/${code}`)
      return true
    }

    case 'advertir':
    case 'warn': {
      if (!(await needTarget())) return true
      const j = targetJids[0]
      const p = findParticipant(meta, [j])
      if (isAdmin(p) || sameUser([j], botIds)) {
        await reply('No puedo advertir a un administrador ni a mí mismo.')
        return true
      }
      const id = p?.id || j
      const key = `${jid}|${bare(id)}`
      const count = (warns.get(key) || 0) + 1
      if (count >= MAX_WARNS) {
        warns.delete(key)
        await sock.groupParticipantsUpdate(jid, [id], 'remove')
        await meme('expulsar', `🚨 ${label(id)} llegó a ${MAX_WARNS} advertencias. Te lo dije, te portaste mal y fuiste castigado.`, { mentions: [id] })
      } else {
        warns.set(key, count)
        await meme('advertir', `⚠️ ${label(id)} te estás portando mal, serás castigado. Advertencia ${count}/${MAX_WARNS}.`, { mentions: [id] })
      }
      return true
    }

    case 'perdonar': {
      if (!(await needTarget())) return true
      const id = findParticipant(meta, [targetJids[0]])?.id || targetJids[0]
      warns.delete(`${jid}|${bare(id)}`)
      await meme('perdonar', `✅ Advertencias de ${label(id)} borradas. Te perdono, pero todo tiene un precio. 😼`, { mentions: [id] })
      return true
    }

    case 'advertencias': {
      const entries = [...warns].filter(([k]) => k.startsWith(`${jid}|`))
      if (!entries.length) {
        await reply('Nadie tiene advertencias en este grupo.')
        return true
      }
      const ids = entries.map(([k]) => `${k.split('|')[1]}@s.whatsapp.net`)
      const lines = entries.map(([k, n]) => `• @${k.split('|')[1]} · ${n}/${MAX_WARNS}`)
      await reply(`📋 *Advertencias*\n${lines.join('\n')}`, { mentions: ids })
      return true
    }
  }
  return false
}

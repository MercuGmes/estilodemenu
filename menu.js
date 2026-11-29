// Menú de Mercu Bot, pensado para leerse bien en pantallas de celular:
// líneas cortas (una por comando), espacio entre secciones y sin símbolos de relleno.
// Formato de WhatsApp: *negrita*, _cursiva_

function formatUptime(ms) {
  const s = Math.floor(ms / 1000)
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (d > 0) return `${d} d ${h} h`
  if (h > 0) return `${h} h ${m} min`
  return `${Math.max(m, 1)} min`
}

function greeting() {
  const hour = new Date().getHours()
  if (hour < 6) return 'Buenas madrugadas'
  if (hour < 12) return 'Buenos días'
  if (hour < 19) return 'Buenas tardes'
  return 'Buenas noches'
}

export function buildMenu({ prefix: p, userName, uptimeMs, maxVideoSeconds }) {
  const cmd = (name, desc) => `• *${p}${name}* · ${desc}`
  return [
    `${greeting()}, *${userName || 'amigo'}* 👋`,
    `_En línea hace ${formatUptime(uptimeMs)}_`,
    '',
    '*🎨  STICKERS*',
    cmd('sticker', 'imagen, GIF o video'),
    cmd('sticker1', 'llena el cuadro'),
    cmd('sticker2', 'completo'),
    cmd('sonido', 'guarda un audio'),
    cmd('quitar', 'descarta el audio'),
    '',
    '*🎲  DIVERSIÓN*',
    cmd('dado', 'tira un dado'),
    cmd('moneda', 'cara o cruz'),
    cmd('8ball', 'la bola mágica'),
    cmd('elegir', 'elijo por ti'),
    cmd('chiste', 'uno malo, garantizado'),
    '',
    '*🤖  IA*',
    cmd('ia', 'pregúntale algo'),
    cmd('iauso', 'cuántas quedan hoy'),
    '',
    '*⚙️  EXTRAS*',
    cmd('ping', '¿sigo despierto?'),
    cmd('menu', 'este menú'),
    '',
    '*🛡️  MODERACIÓN* _(solo admins)_',
    cmd('expulsar', 'saca a alguien'),
    cmd('promover', 'da admin'),
    cmd('degradar', 'quita admin'),
    cmd('advertir', '3 avisos = fuera'),
    cmd('perdonar', 'borra avisos'),
    cmd('advertencias', 'lista de avisos'),
    cmd('cerrar', 'solo admins hablan'),
    cmd('abrir', 'todos escriben'),
    cmd('todos', 'menciona a todos'),
    cmd('link', 'enlace del grupo'),
    '',
    '*💡  EJEMPLOS*',
    `${p}dado 20`,
    `${p}elegir pizza, tacos, sushi`,
    '',
    '*🔊  STICKER CON SONIDO*',
    `Manda un video con audio y escribe *${p}sticker*.`,
    `_Duración máxima: ${maxVideoSeconds} s_`,
  ].join('\n')
}

// Comandos divertidos de texto. Cada uno devuelve el texto a enviar, o null si no existe.

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)]

const BALL = [
  '🟢 Sí, sin duda.',
  '🟢 Todo apunta a que sí.',
  '🟢 Cuenta con ello.',
  '🟡 Pregunta de nuevo más tarde.',
  '🟡 Mejor no te lo digo ahora.',
  '🟡 No lo tengo claro.',
  '🔴 No cuentes con ello.',
  '🔴 Mi respuesta es no.',
  '🔴 Ni en sueños.',
]

const JOKES = [
  '¿Qué le dice un bit a otro? Nos vemos en el bus. 🚌',
  '¿Por qué los programadores confunden Halloween con Navidad? Porque OCT 31 == DEC 25. 🎃',
  'Doctor, vengo a que me revise la vista. Pues ha venido al banco, señor. 🏦',
  '¿Qué hace un pez? Nada. 🐟',
  '¿Cómo se llama el campeón de buceo japonés? Tokofondo. ¿Y el subcampeón? Kasitoko.',
  'Mi wifi y yo tenemos algo en común: nos desconectamos justo cuando más se nos necesita. 📶',
  'Camarero, hay una mosca en mi sopa. Tranquilo, no se la va a comer. 🪰',
]

export function runFun(command, args, { startedAt }) {
  switch (command) {
    case 'dado':
    case 'dice': {
      const faces = Math.min(Math.max(parseInt(args, 10) || 6, 2), 1000)
      return `🎲 Tiré un dado de ${faces} caras y salió: *${1 + Math.floor(Math.random() * faces)}*`
    }

    case 'moneda':
    case 'coin':
      return `🪙 Salió: *${Math.random() < 0.5 ? 'CARA' : 'CRUZ'}*`

    case '8ball':
    case 'bola': {
      if (!args) return '🎱 Hazme una pregunta. Ejemplo: `!8ball ¿aprobaré el examen?`'
      return `🎱 _${args}_\n\n${pick(BALL)}`
    }

    case 'elegir':
    case 'pick': {
      const options = args
        .split(/,|\s+o\s+/i)
        .map((s) => s.trim())
        .filter(Boolean)
      if (options.length < 2) return '🤔 Dame al menos dos opciones. Ejemplo: `!elegir pizza, tacos, sushi`'
      return `🤔 Elijo: *${pick(options)}*`
    }

    case 'chiste':
    case 'joke':
      return `😂 ${pick(JOKES)}`

    case 'ping': {
      const secs = Math.floor((Date.now() - startedAt) / 1000)
      return `🏓 Pong. Llevo ${Math.floor(secs / 60)} min conectado.`
    }

    default:
      return null
  }
}

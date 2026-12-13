const SLURS = [
  'nigger',
  'nigga',
  'niglet',
  'faggot',
  'faggy',
  'retard',
  'chink',
  'gook',
  'spic',
  'kike',
  'wetback',
  'tranny',
  'coon',
  'beaner',
  'dyke',
  'paki',
  'raghead',
  'sandnigger',
]

const normalize = (text: string) =>
  text
    .toLowerCase()
    .replace(/[@4]/g, 'a')
    .replace(/0/g, 'o')
    .replace(/[1!|]/g, 'i')
    .replace(/3/g, 'e')
    .replace(/[5$]/g, 's')
    .replace(/7/g, 't')
    .replace(/[^a-z]/g, '')

export function hasSlur(text: string): boolean {
  const flat = normalize(text)
  if (!flat) return false
  return SLURS.some((slur) => flat.includes(slur))
}

const INVITE_RE = /\b(?:discord\.gg|discord(?:app)?\.com\/invite|t\.me)\/\S+/i
const URL_RE = /https?:\/\/\S+/gi
const REPEAT_CHAR_RE = /(.)\1{7,}/u
const ZALGO_RE = /[\u0300-\u036f]{6,}/

export function checkAutoMod(text: string): string | null {
  if (hasSlur(text)) return "that message isn't allowed here — no slurs"

  if (ZALGO_RE.test(text)) return "zalgo / glitch text isn't allowed"

  if (REPEAT_CHAR_RE.test(text)) return "please don't spam repeated characters"

  const lines = text.split('\n').length
  if (lines > 9) return 'too many line breaks in one message'

  const letters = text.match(/[a-zA-Z]/g)
  if (letters && letters.length >= 12) {
    const upper = letters.filter((ch) => ch >= 'A' && ch <= 'Z').length
    if (upper / letters.length > 0.75) return "please don't type in all caps"
  }

  if (INVITE_RE.test(text)) return "invite links aren't allowed here"

  const urls = text.match(URL_RE)
  if (urls && urls.length > 2) return 'too many links in one message'

  return null
}

import type { IncomingMessage } from 'node:http'

// Domains enrolled with rev.iq. For these hosts the server adds
// `<meta name="abstract-ad-script" content="https://js.rev.iq/<host>">` to index.html.
// The meta tag is inert: it only names the script. Loading it is left to a client-side
// loader that must check the visitor's privacy choice first, and this repo has none yet,
// so nothing loads from this alone.
export const PUBLISHERS: ReadonlySet<string> = new Set([
  'abs.bapujidental.edu',
])

export function hostOf(request: Pick<IncomingMessage, 'headers'>) {
  const raw = String(request.headers['x-forwarded-host'] ?? request.headers.host ?? '')
  return raw.split(',')[0].split(':')[0].trim().toLowerCase().replace(/\.$/, '').replace(/^www\./, '')
}

export function revTag(request: Pick<IncomingMessage, 'headers'>) {
  const host = hostOf(request)
  return PUBLISHERS.has(host) ? `<meta name="abstract-ad-script" content="https://js.rev.iq/${host}">` : ''
}

// Puts the tag at <!--reviq--> if index.html has one, otherwise at the end of <head>
// (before </head>, or before <body> when a minifier dropped the optional </head>).
export function withAdTag(html: string, tag: string) {
  if (!tag) return html
  return html.replace(/<!--reviq-->|<\/head>|<body\b/i, (match) => (match.startsWith('<!--') ? tag : `${tag}${match}`))
}

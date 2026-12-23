import type { ReactNode } from 'react'

export const EMOJI_GROUPS: readonly { label: string; emojis: readonly string[] }[] = [
  { label: 'Reactions', emojis: ['👍', '❤️', '😂', '🔥', '💀', '👀', '🎉', '💯', '🙌', '⚡'] },
  { label: 'Faces', emojis: ['😎', '🤔', '😭', '🤯', '🥳', '😴', '🫶', '🫡', '🤝', '✨'] },
  { label: 'Winter', emojis: ['❄️', '☃️', '🎄', '🎁', '🧣', '☕', '🐻‍❄️', '🦊', '🌟', '🌙'] },
]

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '🔥', '💀', '👀'] as const

export function expandSlashCommand(text: string): string {
  const trimmed = text.trim()
  if (trimmed === '/shrug') return '¯\\_(ツ)_/¯'
  if (trimmed.startsWith('/shrug ')) return `${trimmed.slice(7)} ¯\\_(ツ)_/¯`
  if (trimmed === '/tableflip') return '(╯°□°)╯︵ ┻━┻'
  if (trimmed === '/unflip') return '┬─┬ノ( º _ ºノ)'
  if (trimmed === '/lenny') return '( ͡° ͜ʖ ͡°)'
  return trimmed
}

const TOKEN_RE = /(https?:\/\/[^\s<]+|`[^`\n]+`|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*)/g

export function formatChatText(text: string): ReactNode[] {
  const parts = text.split(TOKEN_RE)
  return parts.map((part, idx) => {
    if (!part) return null
    if (part.startsWith('http://') || part.startsWith('https://')) {
      return (
        <a key={idx} href={part} target="_blank" rel="noreferrer noopener" style={{ color: 'var(--accent)', textDecoration: 'underline' }}>
          {part}
        </a>
      )
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={idx} style={{ background: 'rgba(255,255,255,0.08)', padding: '1px 5px', borderRadius: 4, fontSize: '0.9em' }}>
          {part.slice(1, -1)}
        </code>
      )
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>
    }
    if (part.startsWith('~~') && part.endsWith('~~') && part.length > 4) {
      return <del key={idx} style={{ opacity: 0.7 }}>{part.slice(2, -2)}</del>
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em key={idx}>{part.slice(1, -1)}</em>
    }
    return part
  })
}

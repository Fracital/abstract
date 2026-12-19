import type { ReactNode } from 'react'

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = []
  const re = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|_[^_\n]+_|\[[^\]\n]+\]\((https?:\/\/[^\s)]+)\))/g
  let last = 0
  let i = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) nodes.push(text.slice(last, m.index))
    const tok = m[0]
    const k = `${keyPrefix}-${i++}`
    if (tok.startsWith('`')) {
      nodes.push(<code key={k} className="ai-md-code">{tok.slice(1, -1)}</code>)
    } else if (tok.startsWith('**') || tok.startsWith('__')) {
      nodes.push(<strong key={k}>{renderInline(tok.slice(2, -2), k)}</strong>)
    } else if (tok.startsWith('[') && m[2]) {
      const labelEnd = tok.indexOf('](')
      nodes.push(
        <a key={k} href={m[2]} target="_blank" rel="noopener noreferrer">
          {tok.slice(1, labelEnd)}
        </a>,
      )
    } else {
      nodes.push(<em key={k}>{tok.slice(1, -1)}</em>)
    }
    last = m.index + tok.length
  }
  if (last < text.length) nodes.push(text.slice(last))
  return nodes
}

function renderTextBlocks(text: string, prefix: string): ReactNode[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const out: ReactNode[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i++
      continue
    }
    const key = `${prefix}-${i}`
    const h = /^(#{1,6})\s+(.+)$/.exec(line)
    if (h) {
      const lvl = h[1].length
      const content = renderInline(h[2], key)
      if (lvl === 1) out.push(<h1 key={key}>{content}</h1>)
      else if (lvl === 2) out.push(<h2 key={key}>{content}</h2>)
      else out.push(<h3 key={key}>{content}</h3>)
      i++
      continue
    }
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      out.push(<hr key={key} />)
      i++
      continue
    }
    if (/^\s*>\s?/.test(line)) {
      const quote: string[] = []
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quote.push(lines[i].replace(/^\s*>\s?/, ''))
        i++
      }
      out.push(<blockquote key={key}>{renderTextBlocks(quote.join('\n'), key)}</blockquote>)
      continue
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ''))
        i++
      }
      out.push(<ul key={key}>{items.map((it, j) => <li key={j}>{renderInline(it, `${key}-${j}`)}</li>)}</ul>)
      continue
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ''))
        i++
      }
      out.push(<ol key={key}>{items.map((it, j) => <li key={j}>{renderInline(it, `${key}-${j}`)}</li>)}</ol>)
      continue
    }
    const para: string[] = []
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,6}\s|\s*>\s?|\s*[-*+]\s+|\s*\d+[.)]\s+|\s*([-*_])\1{2,}\s*$)/.test(lines[i])
    ) {
      para.push(lines[i])
      i++
    }
    out.push(<p key={key}>{renderInline(para.join('\n'), key)}</p>)
  }
  return out
}

export function AiMarkdown({ content, onCopyCode }: { content: string; onCopyCode: (code: string) => void }) {
  const parts = content.split(/(```[\s\S]*?```)/g)
  return (
    <>
      {parts.map((part, idx) => {
        if (part.startsWith('```') && part.endsWith('```')) {
          const lines = part.slice(3, -3).split('\n')
          const firstLine = lines[0]?.trim() ?? ''
          const hasLang = /^[a-z0-9+#.-]+$/i.test(firstLine)
          const lang = hasLang ? firstLine : 'code'
          const code = (hasLang ? lines.slice(1) : lines).join('\n')
          return (
            <div key={idx} className="ai-code">
              <div className="ai-code__bar">
                <span>{lang}</span>
                <button type="button" onClick={() => onCopyCode(code)}>
                  Copy
                </button>
              </div>
              <pre>
                <code>{code}</code>
              </pre>
            </div>
          )
        }
        return (
          <div key={idx} className="ai-prose">
            {renderTextBlocks(part, `p${idx}`)}
          </div>
        )
      })}
    </>
  )
}

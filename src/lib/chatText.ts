/**
 * The two-layer 'brief / detailed' syntax for chat body text.
 *
 * Convention: a lone `---` line acts as the separator. Before it is the colloquial short
 * sentence shown to the user by default; after it go details such as rationale, index names,
 * identifiers, and technical terms. The renderer shows only the short sentence by default;
 * the user can expand it. A separator inside a code fence (``` / ~~~) does not count, so a
 * horizontal rule in code is not split apart.
 */
export interface ChatTextParts {
  brief: string
  detail: string
}

function fenceMarkOf(line: string): '```' | '~~~' | null {
  const trimmed = line.trim()
  if (trimmed.startsWith('```')) return '```'
  if (trimmed.startsWith('~~~')) return '~~~'
  return null
}

export function splitChatText(text: string): ChatTextParts {
  const normalized = text.replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  let fence: '```' | '~~~' | null = null

  for (let i = 0; i < lines.length; i++) {
    const mark = fenceMarkOf(lines[i]!)
    if (mark) {
      if (!fence) fence = mark
      else if (fence === mark) fence = null
      continue
    }
    if (fence) continue
    if (lines[i]!.trim() !== '---') continue

    const brief = lines.slice(0, i).join('\n').trim()
    const detail = lines.slice(i + 1).join('\n').trim()
    if (brief && detail) return { brief, detail }
  }

  return { brief: normalized.trim(), detail: '' }
}

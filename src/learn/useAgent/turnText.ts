import type { AgentPart } from '../../agent/types'

/**
 * Take the continuous plain text at the tail of this turn's last hop.
 *
 * Only text fragments after the last hop, stacked consecutively at the end, count: pre-tool
 * phrases such as "let me look that up" and progress notes after tool cards are not sent
 * back as the final answer. If the tail is tool / notice / thinking, this turn did not close
 * normally; return an empty string.
 */
export function trailingTextOf(parts: AgentPart[]): string {
  let hopAt = -1
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].type === 'hop') hopAt = i
  }
  const tail = parts.slice(hopAt + 1)
  let text = ''
  for (let i = tail.length - 1; i >= 0; i--) {
    const part = tail[i]
    if (part.type !== 'text') break
    text = part.text + text
  }
  return text.trim()
}

import type { AgentPart } from '../../agent/types'

/**
 * 取本轮最后一跳末尾的连续正文。
 *
 * 只认最后一个 hop 之后、末尾连续排着的 text 片段：模型在工具调用前说的
 * 「我这就去查」、工具卡片后面的过程说明，都不能被当成最终答复补发。
 * 末尾若是 tool / notice / thinking，说明这一轮不是正常收口，返回空串。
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

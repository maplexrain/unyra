/** 连线沿线标签的宽度估算与截断：CanvasEdges / CanvasEdgeOverlay 共用 */
export const EDGE_LABEL_GAP = 10
export const EDGE_LABEL_CJK_W = 10.5
export const EDGE_LABEL_ASCII_W = 6.2

function charWidth(ch: string): number {
  return /[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? EDGE_LABEL_CJK_W : EDGE_LABEL_ASCII_W
}

export function edgeLabelWidth(text: string): number {
  let width = 0
  for (const ch of text) width += charWidth(ch)
  return width
}

/** 截到指定像素宽；截断时留一个省略号的位置 */
export function clipEdgeLabel(text: string, maxWidth: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean || maxWidth < EDGE_LABEL_CJK_W) return ''
  if (edgeLabelWidth(clean) <= maxWidth) return clean
  let out = ''
  let width = 0
  for (const ch of clean) {
    const w = charWidth(ch)
    if (width + w + EDGE_LABEL_CJK_W > maxWidth) break
    out += ch
    width += w
  }
  return out ? `${out}…` : ''
}

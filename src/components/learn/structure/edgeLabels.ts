/** Width estimation and truncation for edge labels along the line; shared by CanvasEdges / CanvasEdgeOverlay */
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

/** Truncate to a fixed pixel width; leave room for an ellipsis when truncated */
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

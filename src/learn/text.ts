/** Character offset -> line/column (both 1-based) */
export function offsetToLineCol(source: string, offset: number): { line: number; col: number } {
  const before = source.slice(0, offset)
  const line = before.split('\n').length
  const col = offset - before.lastIndexOf('\n')
  return { line, col }
}

/** Compress Markdown / LaTeX into a plain-text fragment suitable for single-line display */
export function plainSnippet(md: string, max = 140): string {
  const s = md
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\$[^$\n]*\$/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_~#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return s.length > max ? `${s.slice(0, max)}…` : s
}

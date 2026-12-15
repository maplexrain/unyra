/**
 * Take the last line of a long body, used for one-line previews such as 'thinking / work in
 * progress'.
 *
 * Strip trailing whitespace first — models often end with a newline; otherwise the 'last line'
 * is always empty. Only search within a trailing window, capped at 240 characters: a thinking
 * body can be a huge single line with no breaks; laying it all out forces the browser to size a
 * giant line box when only the last few dozen characters are visible.
 */
const TAIL_KEEP = 240
const TAIL_WINDOW = 4000

export function lastLineOf(text?: string | null): string {
  if (!text || typeof text !== 'string') return ''
  const window = text.slice(Math.max(0, text.length - TAIL_WINDOW))
  const tail = window.replace(/\s+$/, '')
  if (!tail) return ''
  const i = Math.max(tail.lastIndexOf('\n'), tail.lastIndexOf('\r'))
  const line = i >= 0 ? tail.slice(i + 1) : tail
  return line.length > TAIL_KEEP ? line.slice(line.length - TAIL_KEEP) : line
}

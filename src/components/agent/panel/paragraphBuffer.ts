/**
 * Message body paragraph buffering and splitting.
 *
 * Optimizations:
 * 1. Buffered paragraph rendering: during streaming, each accumulated paragraph (split by
 *    newline) parses and outputs a segment;
 * 2. Block integrity: code fences (``` / ~~~), standalone KaTeX blocks ($$), Markdown
 *    tables (|...|) and blockquotes (>) keep their internal newlines intact, not split by
 *    mistake;
 * 3. Independence: each paragraph is a standalone render unit; appending a new paragraph
 *    re-renders historical paragraphs zero times;
 * 4. Progressive animation: a newly mounted paragraph enters with CSS opacity and a slight
 *    offset animation.
 */

export interface SplitParagraphOptions {
  /** Whether streaming is in progress. If true, the trailing half-sentence without a newline stays in the buffer, waiting for later tokens to form a whole paragraph */
  streaming?: boolean
}

const FENCE_START_REGEX = /^(\s*)(`{3,}|~{3,})/
const FENCE_CLOSE_REGEX = /^(\s*)(`{3,}|~{3,})\s*$/

export function splitParagraphs(text: string, options?: SplitParagraphOptions): string[] {
  if (!text) return []
  const streaming = options?.streaming ?? false
  // Normalize carriage return / line feed
  const normalized = text.replace(/\r\n/g, '\n')
  const lines = normalized.split('\n')
  const hasTrailingNewline = normalized.endsWith('\n')

  const segments: string[] = []
  let current: string[] = []
  let inCode = false
  let fenceChar = ''
  let fenceLen = 0
  let inMath = false
  let inTable = false
  let inQuote = false

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const isLast = i === lines.length - 1
    // If this is the last line, still streaming, and there is no trailing newline, the line is still being generated and has not formed a paragraph
    const isLineComplete = !isLast || !streaming || hasTrailingNewline

    // 1. Inside a code fence
    if (inCode) {
      current.push(line)
      const closeMatch = line.match(FENCE_CLOSE_REGEX)
      if (closeMatch && closeMatch[2].charAt(0) === fenceChar && closeMatch[2].length >= fenceLen) {
        inCode = false
        if (isLineComplete) {
          segments.push(current.join('\n'))
          current = []
        }
      }
      continue
    }

    // 2. Inside a standalone KaTeX block ($$)
    if (inMath) {
      current.push(line)
      if (line.trim() === '$$') {
        inMath = false
        if (isLineComplete) {
          segments.push(current.join('\n'))
          current = []
        }
      }
      continue
    }

    // 3. Code fence opens
    const openFenceMatch = line.match(FENCE_START_REGEX)
    if (openFenceMatch) {
      if (current.length > 0) {
        segments.push(current.join('\n'))
        current = []
      }
      inCode = true
      fenceChar = openFenceMatch[2].charAt(0)
      fenceLen = openFenceMatch[2].length
      current.push(line)
      continue
    }

    // 4. Standalone formula block opens
    if (line.trim() === '$$') {
      if (current.length > 0) {
        segments.push(current.join('\n'))
        current = []
      }
      inMath = true
      current.push(line)
      continue
    }

    // 5. Blank line (paragraph separator): end the currently accumulated content
    if (line.trim() === '') {
      if (current.length > 0) {
        segments.push(current.join('\n'))
        current = []
      }
      inTable = false
      inQuote = false
      continue
    }

    // 6. Markdown table row (|...|)
    const isTableRow = line.trim().startsWith('|') && line.trim().endsWith('|')
    if (isTableRow) {
      if (!inTable && current.length > 0) {
        segments.push(current.join('\n'))
        current = []
      }
      inTable = true
      current.push(line)
      continue
    } else if (inTable) {
      inTable = false
      segments.push(current.join('\n'))
      current = []
    }

    // 7. Blockquote line (>...)
    const isQuoteRow = line.trim().startsWith('>')
    if (isQuoteRow) {
      if (!inQuote && current.length > 0) {
        segments.push(current.join('\n'))
        current = []
      }
      inQuote = true
      current.push(line)
      continue
    } else if (inQuote) {
      inQuote = false
      segments.push(current.join('\n'))
      current = []
    }

    // 8. Indented continuation line (list or code indent), kept in the same block as the previous line
    const isIndented = /^(\s{2,}|\t)\S/.test(line)
    if (isIndented && current.length > 0) {
      current.push(line)
      continue
    }

    // 9. Ordinary single line / paragraph
    if (current.length > 0) {
      segments.push(current.join('\n'))
      current = []
    }
    current.push(line)
    if (isLineComplete) {
      segments.push(current.join('\n'))
      current = []
    }
  }

  // Streaming ends (or static history messages): flush all remaining buffer content as the last paragraph
  if (!streaming && current.length > 0) {
    segments.push(current.join('\n'))
  }

  return segments.filter((s) => s.trim().length > 0)
}

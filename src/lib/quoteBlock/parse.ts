/**
 * Quote fence source parsing.
 *
 * Responsibilities: safe sanitization of custom markup templates (sanitizeTemplate + SAFE_TAGS
 * whitelist), row/column coordinate syntax parsing (normalizeCoords / parseCoordinates), single-rule
 * parsing (comment(...) / mark(...) / legacy-compatible [xx:xx, xx:xx] => <template>), and overall
 * parsing of the ```quote fence (parseQuoteBlock: plain text lines + @file references + rule collection).
 */
import {
  DEFAULT_MARK_TEMPLATE,
  escapeHtml,
  type ParsedQuoteBlock,
  type QuoteItem,
  type QuoteMappingRule,
  type QuoteReference,
} from './types'

/** Safe tags in the whitelist; script, iframe, event bindings, etc. are forbidden */
const SAFE_TAGS = new Set([
  'strong', 'b', 'em', 'i', 'u', 's', 'mark', 'span', 'code',
  'ins', 'del', 'font', 'small', 'sub', 'sup',
])

/** Strip dangerous tags and attributes from the custom template, and force-remove all rounded-corner styles */
export function sanitizeTemplate(rawTemplate: string): string {
  let s = (rawTemplate ?? '').trim()
  if (!s) return DEFAULT_MARK_TEMPLATE

  // Remove script, iframe, object, embed, etc.
  s = s.replace(/<\s*(?:script|iframe|object|embed|style|meta|link)\b[\s\S]*?(?:<\/\s*(?:script|iframe|object|embed|style|meta|link)\s*>|$)/gi, '')
  // Remove on* attributes (e.g. onclick, onerror)
  s = s.replace(/\s+on\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  // Remove javascript: pseudo-protocol
  s = s.replace(/\b(?:href|src)\s*=\s*(?:"javascript:[^"]*"|'javascript:[^']*')/gi, '')
  // Remove any rounded-* class name to ensure strictly no rounded corners
  s = s.replace(/\brounded(?:-[a-z0-9]+)?\b/gi, 'rounded-none')

  // Check whether the tag name is in the safe list
  s = s.replace(/<\/?([a-zA-Z0-9_-]+)([^>]*)>/g, (full, tag: string, _attrs: string) => {
    const lowerTag = tag.toLowerCase()
    if (!SAFE_TAGS.has(lowerTag)) {
      return ''
    }
    return full
  })

  return s
}

function normalizeCoords(l1: number, c1: number, l2: number, c2: number) {
  let startLine = Math.max(1, l1)
  let startCol = Math.max(1, c1)
  let endLine = Math.max(1, l2)
  let endCol = Math.max(1, c2)
  if (startLine > endLine || (startLine === endLine && startCol > endCol)) {
    const tmpL = startLine
    const tmpC = startCol
    startLine = endLine
    startCol = endCol
    endLine = tmpL
    endCol = tmpC
  }
  return { startLine, startCol, endLine, endCol }
}

function parseCoordinates(inner: string): { startLine: number; startCol: number; endLine: number; endCol: number } | null {
  const s = inner.trim()
  if (!s) return null

  // A. Row:col to row:col (e.g. 15:5, 16:7 or 15:5 - 16:7 or 15:5 ~ 16:7 or 15:5 to 16:7)
  const mColonBoth = s.match(/^(\d+)\s*:\s*(\d+)\s*(?:[,\-~至到]|\s+to\s+)\s*(\d+)\s*:\s*(\d+)$/i)
  if (mColonBoth) {
    return normalizeCoords(
      parseInt(mColonBoth[1], 10),
      parseInt(mColonBoth[2], 10),
      parseInt(mColonBoth[3], 10),
      parseInt(mColonBoth[4], 10),
    )
  }

  // B. Column range within one line: row:startCol, endCol (e.g. 15:5, 20 or 15:5 - 20)
  const mColonCol = s.match(/^(\d+)\s*:\s*(\d+)\s*(?:[,\-~至到]|\s+to\s+)\s*(\d+)$/i)
  if (mColonCol) {
    const line = parseInt(mColonCol[1], 10)
    return normalizeCoords(
      line,
      parseInt(mColonCol[2], 10),
      line,
      parseInt(mColonCol[3], 10),
    )
  }

  // C. Single point: row:col (e.g. 15:5)
  const mSinglePos = s.match(/^(\d+)\s*:\s*(\d+)$/)
  if (mSinglePos) {
    const line = parseInt(mSinglePos[1], 10)
    const col = parseInt(mSinglePos[2], 10)
    return normalizeCoords(line, col, line, col)
  }

  // D. Pure row range: row-row (e.g. 15-20 or 15, 20)
  const mLineRange = s.match(/^(\d+)\s*(?:[,\-~至到]|\s+to\s+)\s*(\d+)$/i)
  if (mLineRange) {
    return normalizeCoords(
      parseInt(mLineRange[1], 10),
      1,
      parseInt(mLineRange[2], 10),
      999999,
    )
  }

  // E. Single whole row (e.g. 15)
  const mSingleLine = s.match(/^(\d+)$/)
  if (mSingleLine) {
    const line = parseInt(mSingleLine[1], 10)
    return normalizeCoords(line, 1, line, 999999)
  }

  return null
}

/**
 * Parse comment(coords, annotation content) syntax
 * Coordinate format matches mark exactly: supports 15:5, 16:7, 15:5-16:7, 15:5, 20, 10-15, 15, etc.;
 * annotation content accepts any text or paired quotes.
 */
function parseCommentRule(trimmed: string, customTemplate: string | null): QuoteMappingRule | null {
  const commentMatch = trimmed.match(/^comment\s*\(\s*([\s\S]+?)\s*\)$/i)
  if (!commentMatch) return null

  const inner = commentMatch[1].trim()
  if (!inner) return null

  let coords: ReturnType<typeof parseCoordinates> = null
  let commentText = ''

  const commaIndices: number[] = []
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] === ',') commaIndices.push(i)
  }

  // 1. If there are at least two commas, try the second comma as the split point first (handles a comma inside coords such as 15:5, 16:7)
  if (commaIndices.length >= 2) {
    const splitIdx = commaIndices[1]
    const candidateCoords = inner.slice(0, splitIdx).trim()
    const candidateComment = inner.slice(splitIdx + 1).trim()
    const parsed = parseCoordinates(candidateCoords)
    if (parsed && candidateComment) {
      coords = parsed
      commentText = candidateComment
    }
  }

  // 2. If not matched yet and there is at least one comma, try the first comma as the split point (handles coords with no comma such as 10-15 or 15:5-16:7)
  if (!coords && commaIndices.length >= 1) {
    const splitIdx = commaIndices[0]
    const candidateCoords = inner.slice(0, splitIdx).trim()
    const candidateComment = inner.slice(splitIdx + 1).trim()
    const parsed = parseCoordinates(candidateCoords)
    if (parsed && candidateComment) {
      coords = parsed
      commentText = candidateComment
    }
  }

  if (!coords || !commentText) return null

  // Strip paired quotes possibly wrapping the ends
  const cleanedComment = commentText.replace(/^["'“‘]\s*|\s*["'”’]$/g, '').trim()
  const escapedComment = escapeHtml(cleanedComment)

  let template: string
  if (customTemplate) {
    template = sanitizeTemplate(customTemplate)
  } else {
    template = `<span class="moji-quote-comment cursor-help border-b border-dashed border-seal/80 bg-seal/10 hover:bg-seal/20 text-ink transition-colors" data-comment="${escapedComment}" title="${escapedComment}">{{content}}</span>`
  }

  return {
    ...coords,
    template,
    comment: cleanedComment,
  }
}

/** Normalize one rule string, supporting comment(...), mark(...), and legacy-compatible [xx:xx, xx:xx] => <template> */
export function parseMappingRule(ruleStr: string): QuoteMappingRule | null {
  let trimmed = ruleStr.trim().replace(/^,\s*/, '')
  if (!trimmed) return null

  // Check whether a => template is carried explicitly
  let customTemplate: string | null = null
  const arrowIdx = trimmed.indexOf('=>')
  if (arrowIdx !== -1) {
    customTemplate = trimmed.slice(arrowIdx + 2).trim()
    trimmed = trimmed.slice(0, arrowIdx).trim()
  }

  // Strip a possible single-line brace suffix
  if (customTemplate) {
    if (customTemplate.endsWith('}') && !customTemplate.endsWith('}}') && !customTemplate.includes('{{content}}')) {
      customTemplate = customTemplate.slice(0, -1).trim()
    } else if (customTemplate.endsWith('}') && customTemplate.includes('}}') && customTemplate.endsWith('}} }')) {
      customTemplate = customTemplate.slice(0, -2).trim()
    }
  } else {
    if (trimmed.endsWith('}') && !trimmed.includes('}}')) {
      trimmed = trimmed.slice(0, -1).trim()
    }
  }

  // 1. Match comment(...) syntax
  const commentRule = parseCommentRule(trimmed, customTemplate)
  if (commentRule) return commentRule

  const template = customTemplate ? sanitizeTemplate(customTemplate) : DEFAULT_MARK_TEMPLATE

  // 2. Match mark(...) syntax
  const markMatch = trimmed.match(/^mark\s*\(\s*([\s\S]+?)\s*\)$/i)
  if (markMatch) {
    const coords = parseCoordinates(markMatch[1])
    if (coords) {
      return {
        ...coords,
        template,
      }
    }
    return null
  }

  // 3. Match the bracket form [15:5, 16:7]
  const bracketMatch = trimmed.match(/^\[\s*([\s\S]+?)\s*\]$/)
  if (bracketMatch) {
    const coords = parseCoordinates(bracketMatch[1])
    if (coords) {
      return {
        ...coords,
        template,
      }
    }
    return null
  }

  return null
}

const BLOCK_CLOSE_RE = /(?<!\})\}\s*$/

/**
 * Parse the quote fence source
 */
export function parseQuoteBlock(source: string): ParsedQuoteBlock {
  const lines = (source ?? '').split(/\r?\n/)
  const items: QuoteItem[] = []

  let inRef = false
  let currentRef: QuoteReference | null = null
  let ruleBuffer: string[] = []
  let pendingTextLines: string[] = []

  const flushText = () => {
    if (pendingTextLines.length > 0) {
      const txt = pendingTextLines.join('\n').trim()
      if (txt) {
        items.push({ type: 'text', text: txt })
      }
      pendingTextLines = []
    }
  }

  const flushRef = () => {
    if (currentRef) {
      // Parse the collected rules
      const ruleText = ruleBuffer.join('\n')
      // Split multiple rules by semicolon or newline
      const rawRules = ruleText.split(/[\r\n;]+/).map((s) => s.trim()).filter(Boolean)
      for (const r of rawRules) {
        const rule = parseMappingRule(r)
        if (rule) currentRef.rules.push(rule)
      }
      items.push({ type: 'ref', ref: currentRef })
      currentRef = null
    }
    ruleBuffer = []
    inRef = false
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.trim()

    if (!inRef) {
      // Check whether this is a reference start @path(...)
      if (trimmed.startsWith('@')) {
        flushText()

        // Match @path(10-34) or @path(10-34){ ... }
        // Path supports absolute/relative, with spaces allowed
        const match = trimmed.match(/^@([^(]+)\(\s*(\d+)\s*(?:[,\-~至到]\s*(\d+))?\s*\)(?:\s*\{([\s\S]*))?$/)
        if (match) {
          const filePath = match[1].trim()
          const startNum = parseInt(match[2], 10)
          const endNum = match[3] ? parseInt(match[3], 10) : startNum
          const startLine = Math.max(1, Math.min(startNum, endNum))
          const endLine = Math.max(startLine, Math.max(startNum, endNum))
          const rest = match[4]

          currentRef = {
            filePath,
            startLine,
            endLine,
            rules: [],
          }

          if (rest !== undefined) {
            // With braces
            if (BLOCK_CLOSE_RE.test(rest)) {
              // Closed on one line, e.g. { mark(15:5,16:7) }
              const inside = rest.replace(BLOCK_CLOSE_RE, '').trim()
              if (inside) {
                ruleBuffer.push(inside)
              }
              flushRef()
            } else {
              // Multi-line mode, waiting for the following line's '}'
              inRef = true
              if (rest.trim()) {
                ruleBuffer.push(rest.trim())
              }
            }
          } else {
            // No braces; finish the reference definition directly
            flushRef()
          }
          continue
        }
      }

      // Plain text line
      pendingTextLines.push(line)
    } else {
      // Currently collecting markup rules inside a reference
      if (BLOCK_CLOSE_RE.test(trimmed)) {
        const beforeBrace = trimmed.replace(BLOCK_CLOSE_RE, '').trim()
        if (beforeBrace) {
          ruleBuffer.push(beforeBrace)
        }
        flushRef()
      } else {
        ruleBuffer.push(trimmed)
      }
    }
  }

  if (inRef) {
    flushRef()
  }
  flushText()

  return { items }
}

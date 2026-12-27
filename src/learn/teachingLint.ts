/**
 * Lightweight check before a teaching document is written.
 *
 * Only static warnings for 'it can be written, but rendering breaks'; writing is not
 * blocked:
 * - a known structured component written as a bare tag, not wrapped in a ```component
 *   fence;
 * - formula delimiters using \(..\) / \[..\], or an unmatched count of $, or an
 *   unclosed $$ block.
 *
 * These errors appear as warnings / diagnostics in the node.create / node.update
 * receipt. Real legality still belongs to hard checks such as latexDamageError; here we
 * would rather warn once more than reject the whole body the agent already wrote.
 */

/** Keep in sync with the built-in tags of componentBlock/registry; external components cannot be enumerated statically and are not listed here. */
const BUILTIN_COMPONENT_TAGS = new Set([
  'Notice',
  'Compare',
  'Formula',
  'Steps',
  'Pipeline',
  'Stat',
  'Concept',
  'Breakdown',
  'Quiz',
  'Takeaway',
  'Example',
  'Terms',
  'Plot',
  'Chart',
  'AIQA',
  'Videos',
  'Quote',
  'Pisc',
])

interface PlainText {
  /** Body after removing fenced code blocks and inline code, keeping line breaks so line numbers can be reported */
  text: string
}

/** Replace code blocks and inline code with blanks, so tags / dollar signs in examples are not false-reported */
function stripCode(teaching: string): PlainText {
  const lines = teaching.split(/\r?\n/)
  const out: string[] = []
  let fenceChar = ''
  let fenceLen = 0

  for (const line of lines) {
    const m = line.match(/^\s{0,3}(`{3,}|~{3,})\s*([^\s`]*)/)
    if (!fenceChar) {
      if (m) {
        fenceChar = m[1][0]
        fenceLen = m[1].length
        out.push('')
      } else {
        out.push(line)
      }
      continue
    }
    // Inside a fence: wipe the whole line; the closing marker must use the same character and be no shorter than the opening marker
    if (m && m[1][0] === fenceChar && m[1].length >= fenceLen) {
      fenceChar = ''
      fenceLen = 0
    }
    out.push('')
  }

  return { text: out.join('\n').replace(/`+[^`\n]*`+/g, (s) => ' '.repeat(s.length)) }
}

function lineOf(text: string, index: number): number {
  let line = 1
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === '\n') line++
  return line
}

/**
 * Repair fence markers damaged by hand-escaping inside `String.raw`: the body stores a literal
 * backslash before the backticks (`\`\`\`component`), so no fence is recognized, every component
 * tag inside turns into a bare tag, and the write still reports ok:true. Fix the marker instead of
 * asking the model to re-send a 7k-character body; only line-leading fences are touched, so an
 * inline code sample that legitimately shows an escaped backtick is left alone.
 */
export function normalizeEscapedFences(teaching: string): { text: string; count: number } {
  let count = 0
  const text = teaching.replace(/^([ \t]*)(\\{1,3}`{3,})/gm, (_m, indent: string, marker: string) => {
    count++
    return indent + marker.replace(/\\/g, '')
  })
  return { text, count: count }
}

/** Warnings shown back to the agent; an empty array means no obvious format issue found */
export function teachingWarnings(teaching: string): string[] {
  if (!teaching.trim()) return []
  const { text } = stripCode(teaching)
  const warnings: string[] = []

  // 1) Bare component tags: report built-in components only, so ordinary HTML / math angle brackets are not treated as components
  const bareTags = new Map<string, number>()
  for (const m of text.matchAll(/<([A-Z][A-Za-z0-9]*)(?=[\s/>])/g)) {
    const tag = m[1]
    if (!BUILTIN_COMPONENT_TAGS.has(tag) || bareTags.has(tag)) continue
    bareTags.set(tag, lineOf(text, m.index ?? 0))
  }
  for (const [tag, line] of bareTags) {
    warnings.push(
      `Line ${line}: <${tag}> is not wrapped in a \`\`\`component fence; a bare tag will not render as a component.` +
        ' Wrap the whole component tag block in ```component before writing.',
    )
  }

  // 2) Formula delimiters: \(...\) / \[...\] are not this project's math syntax
  const latexDelim = text.match(/\\[\[(]/)
  if (latexDelim) {
    warnings.push(
      `Line ${lineOf(text, latexDelim.index ?? 0)} contains a \\[ or \\( formula delimiter; this project only recognizes $...$ (inline) and $$...$$ (standalone).`,
    )
  }

  // 3) $ / $$ pairing: ignore escaped \$
  let dollarCount = 0
  let doubleDollarCount = 0
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '$') continue
    let backslashes = 0
    for (let j = i - 1; j >= 0 && text[j] === '\\'; j--) backslashes++
    if (backslashes % 2 === 1) continue
    dollarCount++
    if (text[i + 1] === '$') {
      doubleDollarCount++
      i++
    }
  }
  if (doubleDollarCount % 2 === 1) {
    warnings.push('The $$ block in the body is not closed: standalone formulas must be paired.')
  }
  if (dollarCount % 2 === 1) {
    warnings.push(`The body has ${dollarCount} unescaped $ characters, an odd number; inline formulas must be paired.`)
  }

  return [...new Set(warnings)]
}

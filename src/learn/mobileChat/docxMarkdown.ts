/**
 * Minimal DOCX → Markdown reader for the mobile companion app.
 *
 * The mobile client has no Word engine and no WebView, so a `.docx` is flattened here (renderer
 * side, where the store already knows the file's user-relative path) into the same Markdown the
 * mobile Markdown renderer already understands.
 *
 * Two deliberate choices keep this dependency-free:
 * - ZIP: a tiny central-directory reader + `DecompressionStream('deflate-raw')` instead of JSZip;
 * - OOXML: regex over `word/document.xml` (paragraph styles / numbering / bold-italic / tables),
 *   not a full XML DOM. Text fidelity is the goal, not layout fidelity — images and headers are
 *   dropped on purpose.
 */

const SIG_EOCD = 0x06054b50
const SIG_CENTRAL = 0x02014b50
const SIG_LOCAL = 0x04034b50

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as unknown as BlobPart]).stream()
  const inflated = stream.pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(inflated).arrayBuffer())
}

function findEndOfCentralDirectory(view: DataView): number {
  const min = Math.max(0, view.byteLength - 66_000)
  for (let i = view.byteLength - 22; i >= min; i -= 1) {
    if (view.getUint32(i, true) === SIG_EOCD) return i
  }
  return -1
}

/** Extracts one entry from a ZIP archive; returns null when the entry is missing. */
export async function readZipEntry(bytes: Uint8Array, entryName: string): Promise<Uint8Array | null> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const eocd = findEndOfCentralDirectory(view)
  if (eocd < 0) return null
  const total = view.getUint16(eocd + 10, true)
  let offset = view.getUint32(eocd + 16, true)
  const decoder = new TextDecoder('utf-8')

  for (let i = 0; i < total; i += 1) {
    if (offset + 46 > view.byteLength || view.getUint32(offset, true) !== SIG_CENTRAL) return null
    const method = view.getUint16(offset + 10, true)
    const compressedSize = view.getUint32(offset + 20, true)
    const nameLen = view.getUint16(offset + 28, true)
    const extraLen = view.getUint16(offset + 30, true)
    const commentLen = view.getUint16(offset + 32, true)
    const localOffset = view.getUint32(offset + 42, true)
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLen))
    offset += 46 + nameLen + extraLen + commentLen
    if (name !== entryName) continue

    if (localOffset + 30 > view.byteLength || view.getUint32(localOffset, true) !== SIG_LOCAL) return null
    const localNameLen = view.getUint16(localOffset + 26, true)
    const localExtraLen = view.getUint16(localOffset + 28, true)
    const start = localOffset + 30 + localNameLen + localExtraLen
    const raw = bytes.subarray(start, start + compressedSize)
    if (method === 0) return raw
    if (method === 8) return inflateRaw(raw)
    return null
  }
  return null
}

function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : match
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : match
    }
    switch (body) {
      case 'lt':
        return '<'
      case 'gt':
        return '>'
      case 'amp':
        return '&'
      case 'quot':
        return '"'
      case 'apos':
        return "'"
      default:
        return match
    }
  })
}

function isOn(props: string, tag: string): boolean {
  const bare = new RegExp(`<w:${tag}(?:\\s*/|\\s[^>]*?/>)`, 'i')
  const valued = new RegExp(`<w:${tag}\\s+w:val="(?:1|true|on)"`, 'i')
  const offed = new RegExp(`<w:${tag}\\s+w:val="(?:0|false|off)"`, 'i')
  if (offed.test(props)) return false
  return bare.test(props) || valued.test(props)
}

/** Concatenates `w:r` runs of one paragraph-ish XML fragment, keeping bold / italic markers. */
function runsToInline(xml: string): string {
  let out = ''
  const runRe = /<w:r(?:\s[^>]*)?>([\s\S]*?)<\/w:r>/g
  let run: RegExpExecArray | null
  while ((run = runRe.exec(xml))) {
    const body = run[1] ?? ''
    const rPr = /<w:rPr>([\s\S]*?)<\/w:rPr>/i.exec(body)?.[1] ?? ''
    let text = ''
    const tokenRe = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>|<w:cr\s*\/>/gi
    let token: RegExpExecArray | null
    while ((token = tokenRe.exec(body))) {
      const whole = token[0] ?? ''
      if (whole.startsWith('<w:tab')) text += ' '
      else if (whole.startsWith('<w:br') || whole.startsWith('<w:cr')) text += '\n'
      else text += decodeEntities(token[1] ?? '')
    }
    if (!text) continue
    const bold = isOn(rPr, 'b')
    const italic = isOn(rPr, 'i')
    // Markdown emphasis needs non-space edges; a run that is pure whitespace keeps its plain form.
    if ((bold || italic) && text.trim()) {
      const lead = text.startsWith(' ') ? ' ' : ''
      const tail = text.endsWith(' ') ? ' ' : ''
      const core = text.trim()
      text = `${lead}${bold ? '**' : ''}${italic ? '*' : ''}${core}${italic ? '*' : ''}${bold ? '**' : ''}${tail}`
    }
    out += text
  }
  if (!out) {
    // Paragraphs without runs (rare) still carry plain `w:t` nodes.
    const plain = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/gi
    let plainMatch: RegExpExecArray | null
    while ((plainMatch = plain.exec(xml))) out += decodeEntities(plainMatch[1] ?? '')
  }
  return out
}

function headingLevelOf(chunk: string): number {
  const outline = /<w:outlineLvl\s+w:val="(\d)"/i.exec(chunk)
  if (outline) {
    const level = Number(outline[1]) + 1
    if (level >= 1 && level <= 6) return level
  }
  const style = /<w:pStyle\s+w:val="([^"]+)"/i.exec(chunk)?.[1]?.trim() ?? ''
  const heading = /^heading\s*([1-6])$/i.exec(style) ?? /^([1-6])$/.exec(style)
  if (heading) return Number(heading[1])
  if (/^(title|标题)$/i.test(style)) return 1
  return 0
}

function splitCellText(xml: string): string {
  const paragraphs: string[] = []
  const paragraphRe = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/gi
  let match: RegExpExecArray | null
  while ((match = paragraphRe.exec(xml))) {
    const text = runsToInline(match[1] ?? '').replace(/\s*\n\s*/g, ' ').trim()
    if (text) paragraphs.push(text)
  }
  if (!paragraphs.length) {
    const fallback = runsToInline(xml).replace(/\s*\n\s*/g, ' ').trim()
    if (fallback) paragraphs.push(fallback)
  }
  return paragraphs.join(' ').replace(/\|/g, '\\|')
}

function tableToMarkdown(xml: string): string {
  const rows: string[][] = []
  const rowRe = /<w:tr(?:\s[^>]*)?>([\s\S]*?)<\/w:tr>/gi
  let row: RegExpExecArray | null
  while ((row = rowRe.exec(xml))) {
    const cells: string[] = []
    const cellRe = /<w:tc(?:\s[^>]*)?>([\s\S]*?)<\/w:tc>/gi
    let cell: RegExpExecArray | null
    while ((cell = cellRe.exec(row[1] ?? ''))) cells.push(splitCellText(cell[1] ?? ''))
    if (cells.some((c) => c.trim())) rows.push(cells)
  }
  if (!rows.length) return ''
  const width = Math.max(...rows.map((cells) => cells.length))
  const pad = (cells: string[]): string[] =>
    Array.from({ length: width }, (_, index) => cells[index] ?? '')
  const header = pad(rows[0]!)
  const lines = [`| ${header.join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`]
  for (const cells of rows.slice(1)) lines.push(`| ${pad(cells).join(' | ')} |`)
  return lines.join('\n')
}

function paragraphsToMarkdown(xml: string): string {
  const blocks: string[] = []
  const paragraphRe = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/gi
  let match: RegExpExecArray | null
  while ((match = paragraphRe.exec(xml))) {
    const chunk = match[1] ?? ''
    const text = runsToInline(chunk).trim()
    if (!text) continue
    const level = headingLevelOf(chunk)
    if (level) {
      blocks.push(`${'#'.repeat(level)} ${text.replace(/\n+/g, ' ')}`)
      continue
    }
    if (/<w:pStyle\s+w:val="(?:Quote|IntenseQuote|引用)"/i.test(chunk)) {
      blocks.push(
        text
          .split('\n')
          .map((line) => `> ${line}`)
          .join('\n'),
      )
      continue
    }
    if (/<w:numPr>/i.test(chunk)) {
      blocks.push(
        text
          .split('\n')
          .map((line) => `- ${line}`)
          .join('\n'),
      )
      continue
    }
    blocks.push(text)
  }
  return blocks.join('\n\n')
}

/** Flattens `word/document.xml` into Markdown-ish plain text. */
export function ooxmlToMarkdown(documentXml: string): string {
  const parts: string[] = []
  const tableRe = /<w:tbl(?:\s[^>]*)?>[\s\S]*?<\/w:tbl>/gi
  let last = 0
  let match: RegExpExecArray | null
  while ((match = tableRe.exec(documentXml))) {
    parts.push(paragraphsToMarkdown(documentXml.slice(last, match.index)))
    parts.push(tableToMarkdown(match[0]))
    last = match.index + match[0].length
  }
  parts.push(paragraphsToMarkdown(documentXml.slice(last)))
  return parts
    .map((part) => part.trim())
    .filter(Boolean)
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
}

/** Reads a `.docx` package (raw bytes) into Markdown. Returns '' when the package is unreadable. */
export async function docxToMarkdown(bytes: Uint8Array): Promise<string> {
  const documentXml = await readZipEntry(bytes, 'word/document.xml')
  if (!documentXml) return ''
  return ooxmlToMarkdown(new TextDecoder('utf-8').decode(documentXml))
}
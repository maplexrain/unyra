/**
 * Reference chip: codec, tokenization and DOM shape of the inline `#[{…}]` syntax.
 *
 * A document / exam must be able to be 'dragged into the input → sent to the tutor → the tutor cites
 * it back in the delivery → click to open'; in between there must be a **three-party readable text
 * form** — that is `#[{type:"doc", path:"docs/…", title:"…"}]`: the input renders it as an element
 * (the string itself when sent), the message list renders it as a clickable reference, and the tutor
 * learns its spelling in the system prompt. This module is pure functions only (syntax, loose parsing,
 * SVG icon, chip HTML); it does not know the store and does not attach events — the wiring for opening
 * and landing lives in lib/docChip.
 *
 * Chip convention in the DOM (shared by input and message list):
 * - `data-moji-doc-chip="1"`: identity marker (recognized by serializeEditable / hydrate);
 * - `data-chip`: the payload JSON (read on click to open);
 * - `data-token`: the `#[{…}]` text form (read on copy / send, see composerDoc serialization);
 * - `contenteditable="false"`: inside the input it is **one whole** — deleted as a unit, not split apart.
 */

/** A referenced thing. Fields by type: path kinds give path, exam kinds give examId/attemptId, web gives url, nodeId when available */
export interface ChipPayload {
  type: 'doc' | 'note' | 'super' | 'local' | 'exam' | 'attempt' | 'ws' | 'web'
  /**
   * Path: data-tree relative path (doc/note/super host path), local absolute path (local), or
   * workspace path relative to the current user (ws, shape docs/…/workspace/<report>.md)
   */
  path?: string
  /** Full URL (type:'web'): a reference dragged in from a web page tab; clicking opens one web page tab */
  url?: string
  /** Node id: present when the host dragged it out; whether the tutor's write carries it is hit or miss, and a missing one is reverse-looked-up via path */
  nodeId?: string
  /** Workspace directory (type:'ws'): clicking jumps to the owning node */
  dir?: boolean
  /** Note name (type:'note') */
  note?: string
  /** Super-doc name (type:'super') */
  name?: string
  examId?: string
  /** attemptId present means 'a copy of one exam attempt'; absent means the exam original (click opens the exam window) */
  attemptId?: string
  /** Display name: the short text in the UI. Best when the tutor writes it; chipLabel falls back when missing */
  title?: string
  /** Target id: used to locate node documents under multiple targets, avoiding global same-name node pointer confusion */
  goalId?: string
}

/** MIME in dataTransfer on drag / copy */
export const CHIP_MIME = 'application/x-moji-chip'

/* ---------- Encoding ---------- */

/** token = `#[{…}]`. Key order fixed (type → path → nodeId → dir → note → name → examId → attemptId → url → title); the same thing always encodes to the same text — comparison, dedup and tests rely on this */
export function chipToken(p: ChipPayload): string {
  const parts: string[] = []
  const put = (key: string, v: string | undefined): void => {
    if (v) parts.push(JSON.stringify(key) + ':' + JSON.stringify(v))
  }
  put('type', p.type)
  put('path', p.path)
  put('nodeId', p.nodeId)
  // The workspace directory is not a string value, written separately (agent writing true / omitting both parse back)
  if (p.dir) parts.push('"dir":true')
  put('note', p.note)
  put('name', p.name)
  put('examId', p.examId)
  put('attemptId', p.attemptId)
  put('url', p.url)
  put('title', p.title)
  return '#[{' + parts.join(', ') + '}]'
}

/** JSON stored in dataTransfer / data-chip (without the #[] shell) */
export function chipJson(p: ChipPayload): string {
  return JSON.stringify(p)
}

/* ---------- Parsing ---------- */

const CHIP_TYPES = new Set(['doc', 'note', 'super', 'local', 'exam', 'attempt', 'ws', 'web'])

/** Loose repair: tutor-written JSON may carry bare key names, single quotes / fullwidth quotes / trailing commas — repair once when strict parse fails */
function repairJson(s: string): string {
  return s
    .replace(/[“”＂]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/'/g, '"')
    // Fullwidth colon / comma: harmless inside a string value (colon and comma inside a string do not break JSON), in exchange for key positions returning to normal
    .replace(/：/g, ':')
    .replace(/，/g, ',')
    .replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_-]*)(\s*:)/g, '$1"$2"$3')
    .replace(/,(\s*[}\]])/g, '$1')
}

/** Parse a payload from a JSON text segment; null when unrecognized (caller treats it as plain text) */
export function parseChipJson(raw: string): ChipPayload | null {
  let obj: unknown
  try {
    obj = JSON.parse(raw)
  } catch {
    try {
      obj = JSON.parse(repairJson(raw))
    } catch {
      return null
    }
  }
  if (typeof obj !== 'object' || obj === null) return null
  const rec = obj as Record<string, unknown>
  const type = typeof rec.type === 'string' ? rec.type : ''
  if (!CHIP_TYPES.has(type)) return null
  const str = (k: string): string | undefined => {
    const v = rec[k]
    return typeof v === 'string' && v ? v : undefined
  }
  return {
    type: type as ChipPayload['type'],
    path: str('path'),
    nodeId: str('nodeId'),
    note: str('note'),
    name: str('name'),
    examId: str('examId'),
    attemptId: str('attemptId'),
    url: str('url'),
    title: str('title'),
  }
}

/** Parse from a full `#[{…}]` token; null directly when the shell does not match */
export function parseChipToken(raw: string): ChipPayload | null {
  const m = /^\s*#\[\s*\{([\s\S]*)\}\s*\]\s*$/.exec(raw)
  return m ? parseChipJson('{' + m[1] + '}') : null
}

/** A text segment → alternating sequence of text and chips; things that look like a chip but fail to parse stay in the text as-is */
export function splitChips(text: string): Array<{ kind: 'text'; text: string } | { kind: 'chip'; payload: ChipPayload; token: string }> {
  const out: Array<{ kind: 'text'; text: string } | { kind: 'chip'; payload: ChipPayload; token: string }> = []
  const re = /#\[\s*\{[\s\S]*?\}\s*\]/g
  let last = 0
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const payload = parseChipToken(m[0])
    if (!payload) continue
    if (m.index > last) out.push({ kind: 'text', text: text.slice(last, m.index) })
    out.push({ kind: 'chip', payload, token: m[0] })
    last = m.index + m[0].length
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) })
  return out
}

/* ---------- Markdown isolation: keep the renderer from splitting the token ---------- */

/**
 * Markdown rendering wraps bare URLs in the token into <a> (GFM autolink, swallowing even the trailing
 * `"}]` into the link text), and `#[{…}]` gets split across adjacent text nodes — hydrate looks for
 * tokens per single text node and can never assemble them; every reference with a link hits this.
 * Fix: before rendering, swap parseable tokens for sentinels (Unicode private-use characters, no
 * meaning in markdown, passed through verbatim); after rendering swap back the escaped original, so
 * the token lands whole in one text node and hydrate takes over as usual.
 */
const CHIP_MASK_START = '\uE000'
const CHIP_MASK_END = '\uE001'

/** Pre-render masking: parseable tokens swapped for sentinels; unparseable ones stay as-is (same rule as splitChips) */
export function maskChipTokens(text: string): { masked: string; tokens: string[] } {
  const tokens: string[] = []
  const masked = text.replace(/#\[\s*\{[\s\S]*?\}\s*\]/g, (m) => {
    if (!parseChipToken(m)) return m
    tokens.push(m)
    return CHIP_MASK_START + (tokens.length - 1) + CHIP_MASK_END
  })
  return { masked, tokens }
}

/** Post-render restore: sentinels swapped back to the escaped token (lands in a text node, not a tag); unrecognized sentinels disappear directly */
export function restoreChipTokens(html: string, tokens: string[]): string {
  return html.replace(/\uE000(\d+)\uE001/g, (_m, i: string) => {
    const token = tokens[Number(i)]
    return token === undefined ? '' : escapeHtml(token)
  })
}

/* ---------- Appearance ---------- */

/** Display name: title first, otherwise the natural fallback by type (web without title shows the domain) */
export function chipLabel(p: ChipPayload): string {
  if (p.title) return p.title
  if (p.type === 'attempt') return '试卷副本'
  if (p.type === 'exam') return '试卷'
  if (p.type === 'web' && p.url) {
    try {
      return new URL(p.url).host
    } catch {
      return p.url
    }
  }
  if (p.name) return p.name
  if (p.note) return p.note
  if (p.path) {
    const i = Math.max(p.path.lastIndexOf('/'), p.path.lastIndexOf('\\'))
    return i >= 0 ? p.path.slice(i + 1) : p.path
  }
  return p.type
}

/**
 * One type icon: hand-drawn 16-grid SVG (no icon library — the chip is a string dynamically inserted
 * into the DOM, and React components cannot help). Color shares the same type color as the tab bar /
 * explorer (see components/learn/docTypes): the same thing looks the same in all three places, so the
 * user need not recognize it again.
 */
const CHIP_ICON: Record<ChipPayload['type'], { color: string; d: string[] }> = {
  // Blue: teaching doc (open book)
  doc: { color: '#4a8fd4', d: ['M2 3.5h3.2A2.3 2.3 0 0 1 7.5 5.8v7A1.8 1.8 0 0 0 5.7 11H2z', 'M14 3.5h-3.2a2.3 2.3 0 0 0-2.3 2.3v7a1.8 1.8 0 0 1 1.8-1.8H14z'] },
  // Amber: note (a sheet of paper + two lines of text)
  note: { color: '#d9962e', d: ['M4 2.5h5.5L13 6v7.5H4z', 'M9.5 2.5V6H13', 'M6 9h4.5', 'M6 11.5h4.5'] },
  // Purple: super-doc (an application window)
  super: { color: '#a066d6', d: ['M2.5 3.5h11v9h-11z', 'M2.5 6h11', 'M4.2 4.8h.01', 'M6 4.8h.01'] },
  // Neutral gray: external file (a hard drive)
  local: { color: '#98928a', d: ['M2.5 4.5h11v7h-11z', 'M2.5 8.5h11', 'M11 10.2h.01'] },
  // Neutral gray: file / directory in the node workspace (a drawer box — something real on disk)
  ws: { color: '#98928a', d: ['M2 4.5h4.4L8 6.4h6v7.1H2z', 'M2 8.4h12', 'M5 10.6h4'] },
  // Teal: web page (a globe — meridians, parallels, circle)
  web: { color: '#2aa1b8', d: ['M8 2.5a5.5 5.5 0 1 0 0 11a5.5 5.5 0 1 0 0-11', 'M2.5 8h11', 'M8 2.5c1.9 1.6 1.9 9.4 0 11M8 2.5c-1.9 1.6-1.9 9.4 0 11'] },
  // Seal red: exam (a graduation cap)
  exam: { color: '#c0563a', d: ['M8 2.8 2.5 5.8 8 8.8l5.5-3z', 'M4.8 7.3v2.9c0 .9 1.5 1.9 3.2 1.9s3.2-1 3.2-1.9V7.3'] },
  // Seal red: graded exam copy (score ring + check mark)
  attempt: { color: '#c0563a', d: ['M8 2.5a5.5 5.5 0 1 1-5.5 5.5', 'M2.5 8a5.5 5.5 0 0 1 1.6-3.9', 'M5.8 8.2 7.4 9.8 10.4 6.6'] },
}

export function chipSvg(type: ChipPayload['type']): string {
  const icon = CHIP_ICON[type] ?? CHIP_ICON.doc
  const body = icon.d.map((d) => '<path d="' + d + '"/>').join('')
  return (
    '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="' + icon.color +
    '" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + body + '</svg>'
  )
}

/* ---------- DOM shape ---------- */

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/**
 * Chip HTML (one shared path for input insertion, message list hydrate, drag insertion).
 * The trailing space keeps two consecutive chips from sticking together; styles are the .moji-chip
 * group in styles/chip.css.
 */
export function buildChipHtml(p: ChipPayload): string {
  const label = escapeHtml(chipLabel(p))
  const hoverText = p.type === 'web'
    ? (p.title && p.url ? `${p.title} (${p.url})` : p.title || p.url || label)
    : (p.title || label)
  return (
    '<span class="moji-chip" data-moji-doc-chip="1" data-chip="' + escapeHtml(chipJson(p)) +
    '" data-token="' + escapeHtml(chipToken(p)) +
    '" contenteditable="false" title="' + escapeHtml(hoverText) + '">' +
    chipSvg(p.type) + '<span class="moji-chip-label">' + label + '</span></span>&nbsp;'
  )
}

/**
 * PDF OCR progress (document-level external store, 2026-12-07).
 *
 * Why not a state inside PdfDocView: the OCR lifecycle lives inside PdfPageItem, and the parent only
 * gets the onRequireOcr callback; lifting per-page state to PdfDocView would re-render the whole
 * virtual list whenever any page moves from queued to recognizing. Here a document-level snapshot via
 * useSyncExternalStore: pages write their own cell only, the sidebar subscribes to the version
 * number, and the scrolling list's memo dependencies are unaffected.
 *
 * State granularity is per page: one OCR request is non-streaming, with no token percentage; but
 * queued, started, finished, failed, and plain text without coordinates are all visible in real time.
 */

export type OcrPagePhase =
  | 'idle'
  | 'vector'
  | 'queued'
  | 'running'
  | 'done'
  | 'textOnly'
  | 'empty'
  | 'error'
  | 'off'

export interface OcrPageState {
  phase: OcrPagePhase
  /** Time it entered the queue (queue wait measured from here) */
  queuedAt?: number
  /** Time the request actually started */
  startedAt?: number
  /** End time */
  endedAt?: number
  /** Duration of this recognition (start to end; 0 on cache hit) */
  ms?: number
  /** Failure reason / diagnostic note */
  note?: string
}

export interface OcrDocProgress {
  numPages: number
  pages: Map<number, OcrPageState>
  /** +1 on every write; the useSyncExternalStore snapshot is this */
  version: number
}

export interface OcrProgressSummary {
  total: number
  idle: number
  vector: number
  queued: number
  running: number
  done: number
  textOnly: number
  empty: number
  error: number
  off: number
  /** Text layer available (native or OCR-attached) */
  ready: number
  /** Result available (including failure / no text); excludes idle/queued/running */
  settled: number
  active: number
}

const DOCS = new Map<string, OcrDocProgress>()
const LISTENERS = new Set<() => void>()

function emit(): void {
  for (const listener of LISTENERS) listener()
}

export function subscribeOcrProgress(listener: () => void): () => void {
  LISTENERS.add(listener)
  return () => LISTENERS.delete(listener)
}

/** Initialize/reuse one document's progress table; do not reset if page count is unchanged, to avoid clearing existing state on re-render */
export function initOcrProgress(docPath: string, numPages: number): void {
  const existing = DOCS.get(docPath)
  if (existing && existing.numPages === numPages) return
  const pages = new Map<number, OcrPageState>()
  for (let p = 1; p <= numPages; p++) pages.set(p, { phase: 'idle' })
  DOCS.set(docPath, { numPages, pages, version: (existing?.version ?? 0) + 1 })
  emit()
}

export function disposeOcrProgress(docPath: string): void {
  if (DOCS.delete(docPath)) emit()
}

export function getOcrProgress(docPath: string): OcrDocProgress | undefined {
  return DOCS.get(docPath)
}

export function getOcrProgressVersion(docPath: string): number {
  return DOCS.get(docPath)?.version ?? 0
}

const TERMINAL: ReadonlySet<OcrPagePhase> = new Set([
  'vector',
  'done',
  'textOnly',
  'empty',
  'error',
  'off',
])

/** A page writes its own state; silently dropped if the document was unloaded (file switched) — do not revive the old document */
export function setPageOcrState(
  docPath: string,
  pageNum: number,
  phase: OcrPagePhase,
  note?: string,
): void {
  const doc = DOCS.get(docPath)
  if (!doc || pageNum < 1 || pageNum > doc.numPages) return
  const prev = doc.pages.get(pageNum) ?? { phase: 'idle' as const }
  if (prev.phase === phase && (note ?? prev.note) === prev.note && !TERMINAL.has(phase)) return

  const now = Date.now()
  const next: OcrPageState = { ...prev, phase, note: note ?? prev.note }
  if (phase === 'idle') {
    next.queuedAt = undefined
    next.startedAt = undefined
    next.endedAt = undefined
    next.ms = undefined
    next.note = undefined
  } else if (phase === 'queued') {
    if (prev.phase !== 'queued') next.queuedAt = now
    next.startedAt = undefined
    next.endedAt = undefined
    next.ms = undefined
  } else if (phase === 'running') {
    if (prev.phase !== 'running') next.startedAt = now
    next.endedAt = undefined
    next.ms = undefined
  } else if (TERMINAL.has(phase)) {
    // A cache hit may skip queued/running entirely: duration is 0, do not show it as empty
    next.endedAt = now
    next.ms = next.startedAt ? now - next.startedAt : next.queuedAt ? now - next.queuedAt : 0
  }

  doc.pages.set(pageNum, next)
  doc.version += 1
  emit()
}

export function summarizeOcrProgress(doc: OcrDocProgress | undefined): OcrProgressSummary {
  const summary: OcrProgressSummary = {
    total: doc?.numPages ?? 0,
    idle: 0,
    vector: 0,
    queued: 0,
    running: 0,
    done: 0,
    textOnly: 0,
    empty: 0,
    error: 0,
    off: 0,
    ready: 0,
    settled: 0,
    active: 0,
  }
  if (!doc) return summary
  for (const state of doc.pages.values()) {
    summary[state.phase] += 1
  }
  summary.ready = summary.vector + summary.done
  summary.settled = summary.ready + summary.textOnly + summary.empty + summary.error + summary.off
  summary.active = summary.queued + summary.running
  return summary
}

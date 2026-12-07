/**
 * PDF OCR 进度（文档级外部 store，2026-12-07）。
 *
 * 为什么不在 PdfDocView 里放一个 state：OCR 生命周期在 PdfPageItem 内部，父组件
 * 只拿得到 onRequireOcr 回调；如果把每页状态提升到 PdfDocView，任何一页从排队变
 * 识别中都会让整个虚拟列表重渲染。这里用 useSyncExternalStore 的文档级快照：
 * 页面只写自己那一格，侧栏订阅版本号，滚动列表的 memo 依赖不受影响。
 *
 * 状态粒度是「页面级」：一次 OCR 请求是非流式的，没有 token 百分比；但排队、
 * 开始、结束、失败、纯文本无坐标都能实时看到。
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
  /** 进入队列的时间（排队耗时从这时算） */
  queuedAt?: number
  /** 真正开始请求的时间 */
  startedAt?: number
  /** 结束时间 */
  endedAt?: number
  /** 本次识别耗时（开始到结束；缓存命中为 0） */
  ms?: number
  /** 失败原因 / 诊断备注 */
  note?: string
}

export interface OcrDocProgress {
  numPages: number
  pages: Map<number, OcrPageState>
  /** 每次写入 +1；useSyncExternalStore 的快照就是它 */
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
  /** 有文字层可用（原生或 OCR 挂贴） */
  ready: number
  /** 已出结果（含失败/无文字），不含 idle/queued/running */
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

/** 初始化/复用一份文档的进度表；页数没变就不重置，避免重渲染时把已有状态清空 */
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

/** 页面写自己的状态；文档已被卸载（换文件）时静默丢弃，别把旧文档复活 */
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
    // 缓存命中可能根本没有 queued/running 阶段：耗时给 0，别显示成空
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

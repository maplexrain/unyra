/**
 * Renderer startup timing marks (view together with electron/startup.ts).
 *
 * Marking itself costs almost nothing (just push a performance.now() into an array), so it
 * stays on; **when it is read** is decided by the main process — only a main process with
 * MOJI_STARTUP_TRACE enabled fetches it. The data sits on globalThis.__mojiStartup as a debug
 * hook for troubleshooting, not app state.
 *
 * Align the two clocks before reading:
 * - the performance.now() here is milliseconds **relative to navigation start** (document
 *   creation);
 * - on the main-process side it is **relative to process launch**. The gap is 'Electron boot +
 *   main-process evaluation + window creation'; read it against the main process's main:window
 *   and this side's r:module-eval.
 */
export interface RendererStartup {
  /** [stage name, ms relative to navigation start] */
  marks: Array<[string, number]>
  /** The standard browser-provided metrics (presence and values depend on the kernel) */
  paint: Record<string, number>
  /** A few nodes on the document timeline */
  nav: Record<string, number>
  /** Spans recorded by startupSpan: name → [count, total ms, longest ms] */
  spans: Record<string, [number, number, number]>
  /** What this screen actually is: element count, whether it landed on the login page — to verify 'we are measuring the same UI' */
  screen: { elements: number; login: boolean; text: number }
}

const marks: Array<[string, number]> = []
let done = false

/** Mark a point. Same name may repeat; a later reading overwrites the earlier one of the same name */
export function startupMark(label: string): void {
  marks.push([label, performance.now()])
}

/**
 * Measure a span of synchronous code. For questions like 'how long did this function take':
 * results go into User Timing (performance.measure), are returned with the snapshot, and are
 * aggregated by name.
 */
export function startupSpan<T>(label: string, fn: () => T): T {
  const t0 = performance.now()
  try {
    return fn()
  } finally {
    performance.measure(label, { start: t0, end: performance.now() })
  }
}

const PAINT_KEYS = ['first-paint', 'first-contentful-paint'] as const
const NAV_KEYS = ['domInteractive', 'domContentLoadedEventEnd', 'loadEventEnd'] as const

function snapshot(): RendererStartup {
  const paint: Record<string, number> = {}
  for (const e of performance.getEntriesByType('paint')) {
    if ((PAINT_KEYS as readonly string[]).includes(e.name)) paint[e.name] = e.startTime
  }
  const nav: Record<string, number> = {}
  const n = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
  if (n) for (const k of NAV_KEYS) nav[k] = n[k]
  const spans: Record<string, [number, number, number]> = {}
  for (const e of performance.getEntriesByType('measure')) {
    const cur = spans[e.name] ?? [0, 0, 0]
    spans[e.name] = [cur[0] + 1, cur[1] + e.duration, Math.max(cur[2], e.duration)]
  }
  const text = document.body.innerText ?? ''
  return {
    marks,
    paint,
    nav,
    spans,
    screen: {
      elements: document.getElementsByTagName('*').length,
      login: text.includes('Choose existing user') || text.includes('New explorer'),
      text: text.length,
    },
  }
}

/**
 * Report only after the first frame is actually drawn.
 *
 * Why two rAF layers: React's commit just writes the DOM; the real paint happens on the next
 * frame. Recording only up to commit would read 'not painted yet' as 'done', looking faster
 * than reality. The first rAF runs after paint; the second ensures painting has happened.
 */
export function reportStartupMarks(): void {
  if (done) return
  done = true
  // First wait until the App has actually committed (r:app-commit is marked by its useEffect), then two more frames for the browser to paint.
  // Otherwise rAF may run before React commits, and the reading ends up earlier than commit, which looks like a bug.
  const waitCommit = (left: number): void => {
    if (left <= 0 || marks.some(([l]) => l === 'r:app-commit')) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          startupMark('r:painted')
          const payload = snapshot()
          ;(globalThis as { __mojiStartup?: () => RendererStartup }).__mojiStartup = () => payload
        })
      })
      return
    }
    requestAnimationFrame(() => waitCommit(left - 1))
  }
  waitCommit(300)
}

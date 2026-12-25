/**
 * Startup timing trace.
 *
 * Why this small piece exists: startup speed is a "feeling", and optimizing by feeling only optimizes
 * the wrong place. Turn it on and run once to see where the time actually went:
 *
 *   main:eval      Electron bootstrap + parsing and evaluating the whole main-process bundle (all
 *                  imports land in this step)
 *   main:ready     app ready (protocol, tray, IPC registration all happen before it)
 *   main:window    window object constructed (page not loaded yet)
 *   main:loadFile  page did-finish-load (renderer scripts have finished; bootApp has been awaited)
 *   main:shown     ready-to-show → window actually displayed (the moment the user "sees something")
 *   renderer segments: see src/lib/startupTrace.ts, sent back with the webContents
 *
 * By default it does nothing at all (one `process.env` read). To inspect it, point MOJI_STARTUP_TRACE
 * at a file:
 *
 *   $env:MOJI_STARTUP_TRACE="$PWD\startup.json"; npm start
 *   # packaged build: set the env var then launch the exe
 *   # add MOJI_STARTUP_TRACE_EXIT=1 to exit itself after writing (for scripts/startup-trace.mjs)
 *
 * Why write a file instead of printing: GUI processes on Windows have no parent console, so stdout
 * cannot be captured; writing JSON also lets scripts read it back for "before / after" comparison.
 */
import { writeFileSync } from 'node:fs'

export interface StartupMark {
  /** Stage name */
  label: string
  /**
   * performance.now() reading. Note its zero point (performance.timeOrigin) is **not** process start;
   * observed ~70 ms after process launch (Node's performance timeline is built during Electron
   * bootstrap), so it can only measure **deltas between stages**; to see "how long since the user
   * double-clicked", use the wall clock.
   */
  ms: number
  /** Wall clock (Date.now()): same clock as external observation scripts; can compute time "relative to process creation" directly */
  wall: number
}

const target = process.env.MOJI_STARTUP_TRACE ?? ''
let enabled = false
const marks: StartupMark[] = []
let rendererMarks: unknown = null
let flushed = false

export function startupTraced(): boolean {
  return enabled
}

/** Enable tracing. Must be called before any lap (first thing in main.ts) */
export function initStartupTrace(): boolean {
  if (!target) return false
  enabled = true
  // The first lap is recorded here: the earliest moment recordable is the last line of main-process module evaluation
  lap('main:eval')
  return true
}

/** Record a lap. Does nothing when tracing is off (no cost even on hot-path call sites) */
export function lap(label: string): void {
  if (!enabled) return
  marks.push({ label, ms: performance.now(), wall: Date.now() })
}

/** The copy sent back by the renderer (shape in src/lib/startupTrace.ts), stored verbatim */
export function setRendererMarks(payload: unknown): void {
  if (!enabled || rendererMarks) return
  rendererMarks = payload
}

export function startupSpent(): number {
  return marks.length ? marks[marks.length - 1].ms : 0
}

/** Write to disk. A write failure is ignored — breaking the app just to measure time is the dumbest failure mode. */
export function flushStartupTrace(note?: string): void {
  if (!enabled || flushed) return
  flushed = true
  try {
    writeFileSync(
      target,
      JSON.stringify(
        {
          startedAt: new Date(marks.length ? marks[0].wall : Date.now()).toISOString(),
          wallAtFlush: Date.now(),
          note: note ?? null,
          main: marks,
          renderer: rendererMarks,
        },
        null,
        2,
      ),
      'utf-8',
    )
  } catch (err) {
    console.error('[startup] Failed to write trace result:', err)
  }
}

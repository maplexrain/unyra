/**
 * Persist main-window size and position: the state file's path and shape, reading it back, and
 * writing changes back out. Throttled writes and the "synchronous flush on close" trade-off are
 * described in the respective functions below.
 */
import { app, BrowserWindow } from 'electron'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'

const STATE_FILE = () => path.join(app.getPath('userData'), 'window-state.json')

export interface WindowState {
  x?: number
  y?: number
  width: number
  height: number
  isMaximized: boolean
}

const DEFAULT_STATE: WindowState = { width: 1280, height: 860, isMaximized: false }

export async function loadWindowState(): Promise<WindowState> {
  try {
    const raw = JSON.parse(await fsp.readFile(STATE_FILE(), 'utf-8')) as Partial<WindowState>
    const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
    return {
      width: num(raw.width, DEFAULT_STATE.width),
      height: num(raw.height, DEFAULT_STATE.height),
      x: typeof raw.x === 'number' ? raw.x : undefined,
      y: typeof raw.y === 'number' ? raw.y : undefined,
      isMaximized: Boolean(raw.isMaximized),
    }
  } catch {
    // File missing or corrupted: fall back to defaults; not an error
    return { ...DEFAULT_STATE }
  }
}

/** Remember window size and position (throttled writes to avoid frequent IO while dragging) */
export function attachWindowStatePersistence(win: BrowserWindow): void {
  let normalBounds = win.getBounds()
  let timer: ReturnType<typeof setTimeout> | null = null

  const snapshot = (): WindowState => {
    const isMaximized = win.isMaximized()
    // When maximized, getBounds returns the screen size; preserve the normal size from before maximizing
    if (!isMaximized) normalBounds = win.getBounds()
    return { ...normalBounds, isMaximized }
  }

  const save = (): void => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      void fsp.writeFile(STATE_FILE(), JSON.stringify(snapshot(), null, 2), 'utf-8').catch(() => {})
    }, 400)
  }

  win.on('resize', save)
  win.on('move', save)
  win.on('maximize', save)
  win.on('unmaximize', save)
  // Flush synchronously on close so the last change inside the throttle window is not lost
  win.on('close', () => {
    if (timer) clearTimeout(timer)
    try {
      fs.writeFileSync(STATE_FILE(), JSON.stringify(snapshot(), null, 2), 'utf-8')
    } catch {
      // If it cannot be written, drop the memory; do not block quit
    }
  })
}

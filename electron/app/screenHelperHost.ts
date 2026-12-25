import { spawn, execFile, type ChildProcess } from 'node:child_process'
import path from 'node:path'
import fs from 'node:fs'
import { app } from 'electron'
import { parseScreenshotHotkey, type ScreenshotHotkey } from './screenshotHotkey'
import { t } from '../i18n'

let hookProcess: ChildProcess | null = null
let triggerCallback: (() => void) | null = null
let isStarting = false
/** Currently active global screenshot hotkey. Default F1; overridden by the user's modified binding after the renderer starts. */
let currentHotkey: ScreenshotHotkey = { vk: 0x70, mods: 0 }
let windowQueryResolvers: Array<(rects: Array<{ x: number; y: number; width: number; height: number; title?: string }>) => void> = []
let snapResolvers: Array<(res: { imagePath: string; windows: Array<{ x: number; y: number; width: number; height: number; title?: string }> } | null) => void> = []
/** Reply queue for IME_GET (current keyboard layout HKL of the foreground window; null if unreadable) */
let imeGetResolvers: Array<(hkl: number | null) => void> = []
/** Reply queue for IME_SET (whether delivery succeeded; timeout/error = false) */
let imeSetResolvers: Array<(ok: boolean) => void> = []
let activeSnapPath: string | null = null

const CSC_PATH = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe'

function getHelperExePath(): string {
  const unpackedDir = __dirname.replace('app.asar', 'app.asar.unpacked')
  const candidates = [
    path.join(unpackedDir, 'screenHelper.exe'),
    path.join(unpackedDir, 'app', 'screenHelper.exe'),
    path.join(__dirname, 'screenHelper.exe'),
    path.join(__dirname, 'app', 'screenHelper.exe'),
    path.join(__dirname, '..', 'electron', 'app', 'screenHelper.exe'),
  ]
  for (const p of candidates) {
    if (fs.existsSync(p)) return p
  }
  return candidates[0]
}

function getHelperCsPath(): string {
  const candidates = [
    path.join(__dirname, 'screenHelper.cs'),
    path.join(__dirname, 'app', 'screenHelper.cs'),
    path.join(__dirname, '..', 'electron', 'app', 'screenHelper.cs'),
  ]
  for (const p of candidates) {
    if (fs.existsSync(p)) return p
  }
  return candidates[0]
}

function sendHotkeyToHelper(proc: ChildProcess): void {
  if (!proc.stdin || proc.killed) return
  try {
    proc.stdin.write(`SETKEY ${currentHotkey.vk} ${currentHotkey.mods}\n`)
  } catch {
    // Writing the pipe right after the helper exits errors out; it is re-dispatched on next launch
  }
}

/**
 * Update the system-level screenshot hotkey. Called immediately after the renderer rebinds; if the
 * helper is not up yet, remember it and re-send after spawn succeeds, so early startup does not still
 * grab the old binding under default F1.
 */
export function setGlobalScreenshotShortcut(combo: string): { ok: boolean; error?: string } {
  const parsed = parseScreenshotHotkey(combo)
  if (!parsed) return { ok: false, error: t('Unrecognized screenshot shortcut') }
  currentHotkey = parsed
  if (process.platform !== 'win32') return { ok: true }
  if (hookProcess) sendHotkeyToHelper(hookProcess)
  return { ok: true }
}

/**
 * Ensure the screenHelper.exe native helper exists; if absent or newer source than artifact,
 * compile on the fly with the built-in system csc (the .cs changed but the exe is old must be
 * rebuilt, otherwise stale logic keeps running).
 */
function ensureHelperExe(): Promise<boolean> {
  const exePath = getHelperExePath()
  // In packaged mode the install directory is usually read-only; if a pre-unpacked exe exists, use it directly and skip runtime csc
  if (app.isPackaged && fs.existsSync(exePath)) {
    return Promise.resolve(true)
  }
  const csPath = getHelperCsPath()
  if (!fs.existsSync(csPath) || !fs.existsSync(CSC_PATH)) {
    return Promise.resolve(fs.existsSync(exePath))
  }
  if (fs.existsSync(exePath) && fs.statSync(exePath).mtimeMs >= fs.statSync(csPath).mtimeMs) {
    return Promise.resolve(true)
  }

  return new Promise((resolve) => {
    execFile(
      CSC_PATH,
      ['/nologo', '/optimize+', '/target:winexe', '/r:System.Drawing.dll', `/out:${exePath}`, csPath],
      () => {
        // Fall back to the old exe when compilation fails but it still exists: a dead helper hurts more than a half-step-old version
        resolve(fs.existsSync(exePath))
      },
    )
  })
}

/**
 * Launch the global screenshot hotkey listener and high-speed window probe helper:
 * - Pure low-level keyboard hook; calls CallNextHookEx unconditionally, never intercepts/eats keys;
 * - hotkey dispatched dynamically via `setGlobalScreenshotShortcut`, default F1; the old key stops
 *   working immediately after rebinding;
 * - responds instantly whether minimized, unfocused, in a fullscreen game, or in any app;
 * - native BitBlt millisecond fullscreen HD hardware capture, eliminating WebRTC black screens;
 * - built-in high-performance DWM real-viewport enumeration, naturally preserving native Z-order.
 */
export async function startGlobalScreenshotShortcut(onTrigger: () => void): Promise<void> {
  triggerCallback = onTrigger
  if (process.platform !== 'win32' || hookProcess || isStarting) {
    return
  }

  isStarting = true
  const ok = await ensureHelperExe()
  if (!ok) {
    isStarting = false
    return
  }

  try {
    const exePath = getHelperExePath()
    const proc = spawn(exePath, [], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    })

    hookProcess = proc

    // The hotkey may already have been dispatched by the renderer before the helper started; re-send right after spawn,
    // otherwise the process listens on default F1 for one beat first.
    sendHotkeyToHelper(proc)

    proc.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8')
      const lines = text.split(/\r?\n/)

      for (const rawLine of lines) {
        const line = rawLine.trim()
        if (!line) continue

        // 1. Current global screenshot hotkey triggered
        if (line === 'TRIGGER') {
          try {
            triggerCallback?.()
          } catch (err) {
            console.error('[ScreenHelperHost] trigger callback error:', err)
          }
        } else if (line.startsWith('WINJSON:')) {
          // 2. High-speed independent window query result returned
          const jsonStr = line.slice(8)
          try {
            const list = JSON.parse(jsonStr)
            const resolvers = [...windowQueryResolvers]
            windowQueryResolvers = []
            for (const r of resolvers) {
              r(Array.isArray(list) ? list : [])
            }
          } catch {
            const resolvers = [...windowQueryResolvers]
            windowQueryResolvers = []
            for (const r of resolvers) r([])
          }
        } else if (line.startsWith('SNAP_OK:')) {
          // 3. Native BitBlt capture and instant window list completed together
          const jsonStr = line.slice(8)
          let windows: Array<{ x: number; y: number; width: number; height: number; title?: string }> = []
          try {
            const list = JSON.parse(jsonStr)
            windows = Array.isArray(list) ? list : []
          } catch {}
          const imgPath = activeSnapPath || ''
          const resolvers = [...snapResolvers]
          snapResolvers = []
          for (const r of resolvers) {
            r({ imagePath: imgPath, windows })
          }
        } else if (line.startsWith('SNAP_ERR:')) {
          const resolvers = [...snapResolvers]
          snapResolvers = []
          for (const r of resolvers) r(null)
        } else if (line.startsWith('IME:')) {
          // IME query reply (foreground window current keyboard layout HKL, decimal)
          const v = Number(line.slice(4))
          const resolvers = [...imeGetResolvers]
          imeGetResolvers = []
          for (const r of resolvers) r(Number.isFinite(v) && v > 0 ? v : null)
        } else if (line.startsWith('IME_ERR:')) {
          const getResolvers = [...imeGetResolvers]
          imeGetResolvers = []
          for (const r of getResolvers) r(null)
          const setResolvers = [...imeSetResolvers]
          imeSetResolvers = []
          for (const r of setResolvers) r(false)
        } else if (line === 'IME_OK') {
          const setResolvers = [...imeSetResolvers]
          imeSetResolvers = []
          for (const r of setResolvers) r(true)
        }
      }
    })

    proc.on('exit', () => {
      hookProcess = null
      isStarting = false
      const resolvers = [...windowQueryResolvers]
      windowQueryResolvers = []
      for (const r of resolvers) r([])
      const sResolvers = [...snapResolvers]
      snapResolvers = []
      for (const r of sResolvers) r(null)
      const gResolvers = [...imeGetResolvers]
      imeGetResolvers = []
      for (const r of gResolvers) r(null)
      const stResolvers = [...imeSetResolvers]
      imeSetResolvers = []
      for (const r of stResolvers) r(false)
    })

    proc.on('error', (err) => {
      console.warn('[ScreenHelperHost] helper error:', err)
      hookProcess = null
      isStarting = false
    })
  } catch (e) {
    console.warn('[ScreenHelperHost] spawn helper failed:', e)
    isStarting = false
  }
}

/**
 * Fetch native fullscreen capture and Z-order window list together (BitBlt + DWM enumeration run by
 * the resident screenHelper).
 */
export function snapViaHelper(
  physX: number,
  physY: number,
  physW: number,
  physH: number,
  filePath: string,
  timeoutMs = 1200,
): Promise<{ imagePath: string; windows: Array<{ x: number; y: number; width: number; height: number; title?: string }> } | null> {
  if (!hookProcess || hookProcess.killed || !hookProcess.stdin) {
    return Promise.resolve(null)
  }

  activeSnapPath = filePath

  return new Promise((resolve) => {
    let done = false
    const timer = setTimeout(() => {
      if (!done) {
        done = true
        resolve(null)
      }
    }, timeoutMs)

    snapResolvers.push((res) => {
      if (!done) {
        done = true
        clearTimeout(timer)
        resolve(res)
      }
    })

    try {
      hookProcess?.stdin?.write(`SNAP ${physX} ${physY} ${physW} ${physH} ${filePath}\n`)
    } catch {
      if (!done) {
        done = true
        clearTimeout(timer)
        resolve(null)
      }
    }
  })
}

/**
 * Real-time native window-list query at ~0.5 ms (via the resident screenHelper process).
 */
export function queryWindowsViaHelper(
  timeoutMs = 150,
): Promise<Array<{ x: number; y: number; width: number; height: number; title?: string }>> {
  if (!hookProcess || hookProcess.killed || !hookProcess.stdin) {
    return Promise.resolve([])
  }

  return new Promise((resolve) => {
    let done = false
    const timer = setTimeout(() => {
      if (!done) {
        done = true
        resolve([])
      }
    }, timeoutMs)

    windowQueryResolvers.push((rects) => {
      if (!done) {
        done = true
        clearTimeout(timer)
        resolve(rects)
      }
    })

    try {
      hookProcess?.stdin?.write('WINDOWS\n')
    } catch {
      if (!done) {
        done = true
        clearTimeout(timer)
        resolve([])
      }
    }
  })
}

/**
 * Read back the foreground window's current keyboard layout (HKL, decimal; null if unreadable /
 * helper absent). Used by the vim IME auto-switch to remember "which IME the user used before entering
 * normal mode".
 */
export function queryImeViaHelper(timeoutMs = 300): Promise<number | null> {
  if (!hookProcess || hookProcess.killed || !hookProcess.stdin) {
    return Promise.resolve(null)
  }

  return new Promise((resolve) => {
    let done = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const resolver = (hkl: number | null) => {
      if (done) return
      done = true
      if (timer !== undefined) clearTimeout(timer)
      resolve(hkl)
    }
    timer = setTimeout(() => {
      if (!done) {
        done = true
        imeGetResolvers = imeGetResolvers.filter((r) => r !== resolver)
        resolve(null)
      }
    }, timeoutMs)

    imeGetResolvers.push(resolver)
    try {
      hookProcess?.stdin?.write('IME_GET\n')
    } catch {
      if (!done) {
        done = true
        if (timer !== undefined) clearTimeout(timer)
        resolve(null)
      }
    }
  })
}

/**
 * Switch the foreground window's keyboard layout (async dispatch; true = the helper acknowledged
 * delivery, whether the layout loaded successfully is separate).
 */
export function setImeViaHelper(hkl: number, timeoutMs = 300): Promise<boolean> {
  if (!hookProcess || hookProcess.killed || !hookProcess.stdin || !Number.isFinite(hkl) || hkl <= 0) {
    return Promise.resolve(false)
  }

  return new Promise((resolve) => {
    let done = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const resolver = (ok: boolean) => {
      if (done) return
      done = true
      if (timer !== undefined) clearTimeout(timer)
      resolve(ok)
    }
    timer = setTimeout(() => {
      if (!done) {
        done = true
        imeSetResolvers = imeSetResolvers.filter((r) => r !== resolver)
        resolve(false)
      }
    }, timeoutMs)

    imeSetResolvers.push(resolver)
    try {
      hookProcess?.stdin?.write(`IME_SET ${Math.round(hkl)}\n`)
    } catch {
      if (!done) {
        done = true
        if (timer !== undefined) clearTimeout(timer)
        resolve(false)
      }
    }
  })
}

/**
 * Stop and release the global hotkey and native helper.
 */
export function stopGlobalScreenshotShortcut(): void {
  triggerCallback = null
  if (hookProcess) {
    try {
      hookProcess.stdin?.write('EXIT\n')
    } catch {}
    try {
      hookProcess.kill()
    } catch {}
    hookProcess = null
  }
  isStarting = false
  windowQueryResolvers = []
  snapResolvers = []
  imeGetResolvers = []
  imeSetResolvers = []
}

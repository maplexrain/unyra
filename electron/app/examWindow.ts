/**
 * Owns everything about the exam window (second BrowserWindow): open window, state forwarding, close
 * interception, and its IPC.
 *
 * The four module-level states (examWindow / examAllowClose / examCloseReason / examInitialState)
 * deliberately stay in this file with the functions reading/writing them: they are singleton semantics;
 * splitting them into two modules would make two copies.
 */
import { rpcMain } from '../rpc/main'
import { BrowserWindow } from 'electron'
import path from 'node:path'
import { t } from '../i18n'
import { startupBackground } from '../storage'
import { DEV_SERVER_URL, isDev } from './startup'
import { appTaskbarIcon } from './icon'
import { attachConsoleForwarding, hardenLinks, currentWorkAreas } from './windows'
import { fitWindowBoundsToWorkAreas } from './windowBounds'
import { mainWindow } from './mainWindow'
import {
  cropExamAnswerImage,
  previewExamCropBox,
  rotateExamSheet,
  type CropBoxInput,
} from '../exam/imageCrop'

/* ---------- Exam window ---------- */

/** Why the exam window closed: the main window uses this to decide how much cleanup to do (whether to keep that round of answers) */
export type ExamCloseReason = 'host' | 'quit' | 'closed'

/**
 * Exam window: a second BrowserWindow with the **same render bundle** as the main window, branched by
 * query param `?examWindow=1` (the renderer recognizes this param itself; the main process does not
 * care what it renders as).
 *
 * This section does only three things — open, forward, close — and **does not interpret exam data**:
 * payloads pass through verbatim as unknown. Data ownership is deliberate too: the main window is the
 * only writer to disk; the exam window only sends events and receives state. "Who is authoritative"
 * relies on structure, not convention — two windows each writing half is the design that really loses
 * data.
 */
let examWindow: BrowserWindow | null = null
/** Whether this close has been released already (confirm abandon / submitted / main window requested / app exit) */
let examAllowClose = false
/** Reason to report to the main window when the window really closes */
let examCloseReason: ExamCloseReason = 'closed'
/** State handed over by the main window when opening: resent once after the page loads (delivery not guaranteed; see openExamWindow) */
let examInitialState: unknown

/**
 * Main window: the one other than the exam window.
 *
 * Cannot reuse mainWindow()'s "take the first" below: the exam window is a window too; once the main
 * window closes first, `getAllWindows()[0]` becomes the exam window and events would be sent back to
 * itself (symptom: the main window never receives "exam window closed" and the state stays stuck in
 * "exam in progress").
 */
function hostWindow(): BrowserWindow | null {
  const win = mainWindow()
  if (!win || win.isDestroyed() || win === examWindow) return null
  return win ?? null
}

/** Send to the main window. Drop silently if the main window is gone — the exam window is an orphan now; wait for it to close itself */
function sendToHost(channel: string, payload: unknown): void {
  const win = hostWindow()
  if (!win || win.webContents.isDestroyed()) return
  win.webContents.send(channel, payload)
}

/** Send to the exam window. Drop if not open or being destroyed (messages may still be in flight during close) */
function sendToExam(channel: string, payload?: unknown): void {
  if (!examWindow || examWindow.isDestroyed()) return
  if (examWindow.webContents.isDestroyed()) return
  examWindow.webContents.send(channel, payload)
}

/**
 * Open the exam window. If already open, bring that one to the front (`reused: true`); never open a
 * second — two windows against the same paper each record their own answer times and screen-switch
 * logs, and afterward neither can say which counts.
 */
export async function openExamWindow(payload: unknown): Promise<{ ok: boolean; reused?: boolean; error?: string }> {
  examInitialState = payload
  if (examWindow && !examWindow.isDestroyed()) {
    if (examWindow.isMinimized()) examWindow.restore()
    examWindow.focus()
    if (payload !== undefined) sendToExam('exam:state', payload)
    return { ok: true, reused: true }
  }

  examAllowClose = false
  examCloseReason = 'closed'
  examInitialState = payload

  const isMac = process.platform === 'darwin'
  // 1180×820 is the preferred size; shrink/center it when the current screen is smaller
  // (e.g. a 1366×768 laptop) instead of opening a window taller than the work area.
  const fittedExam = fitWindowBoundsToWorkAreas(
    { width: 1180, height: 820 },
    currentWorkAreas(),
    { minWidth: 860, minHeight: 600 },
  )
  const win = new BrowserWindow({
    x: fittedExam.x,
    y: fittedExam.y,
    width: fittedExam.width,
    height: fittedExam.height,
    minWidth: Math.min(860, fittedExam.width),
    minHeight: Math.min(600, fittedExam.height),
    // Same reason as the main window: lay down the background before the first frame, so dark themes no longer flash white on open
    backgroundColor: startupBackground(),
    title: t('Unyra · Exam'),
    icon: appTaskbarIcon(),
    show: false,
    ...(isMac
      ? {
          titleBarStyle: 'hiddenInset' as const,
          trafficLightPosition: { x: 14, y: 16 },
        }
      : {
          frame: false,
        }),
    webPreferences: {
      // Same preload as the main window: the renderer tells which side it is via ?examWindow=1
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  })
  examWindow = win

  win.once('ready-to-show', () => win.show())
  attachConsoleForwarding(win)
  // The exam window also has links (questions, explanations): same rule, all handed to the system browser
  hardenLinks(win.webContents)

  /**
   * Close interception: closing mid-exam must be decided by the exam UI itself (prompt "confirm abandon
   * / submitted"), so block the default behavior first, then let it ask.
   *
   * The only release criterion is examAllowClose — it becomes true on just two paths: the exam UI calls
   * examGuest.allowClose(), or the main window calls examHost.close() (including the app-exit run). Do
   * not add "submitted already, allow" judgments here: the main process does not interpret exam data and
   * cannot know whether that round was actually submitted.
   */
  win.on('close', (event) => {
    if (examAllowClose) return
    event.preventDefault()
    if (win.webContents.isDestroyed()) return
    win.webContents.send('exam:confirmClose')
  })

  win.on('closed', () => {
    examWindow = null
    examInitialState = undefined
    sendToHost('exam:windowClosed', { reason: examCloseReason })
    examCloseReason = 'closed'
  })

  /**
   * When the main window is gone, close the exam window too: otherwise it is the last window, and the app
   * neither exits (window-all-closed does not fire) nor has anyone who can push state to it — a dead
   * empty window.
   *
   * The listener is detached when the exam window closes: the main window may be recreated (tray /
   * activate); attaching one listener per exam would leave two copies on the second run.
   */
  const host = hostWindow()
  const onHostGone = (): void => closeExamWindow('quit')
  host?.once('closed', onHostGone)
  win.once('closed', () => host?.removeListener('closed', onHostGone))

  /**
   * After the page loads, resend the state handed over at open.
   *
   * Be clear this is not guaranteed to arrive: the renderer's onState listener usually lives in a React
   * effect, later than did-finish-load, so this send may land before the listener attaches — send has no
   * receipt. **The reliable path is "the exam UI emits a ready signal after attaching its listener; the
   * main window pushes once more on receipt"**; this just kicks it along to save one round trip in the
   * common case.
   */
  win.webContents.once('did-finish-load', () => {
    if (examInitialState !== undefined) sendToExam('exam:state', examInitialState)
  })

  try {
    if (DEV_SERVER_URL) {
      await win.loadURL(DEV_SERVER_URL + '?examWindow=1')
    } else {
      await win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), { query: { examWindow: '1' } })
    }
    /**
     * Open DevTools automatically in development (same rule as the main window; see windows.ts):
     * always open in dev to debug the exam window's own branch; in packaged builds open explicitly with
     * MOJI_DEVTOOLS=1. Detached mode: separate window, not crowding the exam paper.
     */
    if (isDev || process.env.MOJI_DEVTOOLS === '1') {
      win.webContents.openDevTools({ mode: 'detach' })
    }
    return { ok: true }
  } catch (err) {
    // Load failure (dev server half-dead, build artifact missing): tear down the half-built window before reporting failure.
    // Without destroy, examWindow stays "open"; every later open takes the reused path,
    // and clicking "exam" does nothing, with no way to find the cause.
    if (!win.isDestroyed()) win.destroy()
    examWindow = null
    return { ok: false, error: err instanceof Error ? err.message : t('Couldn\'t open the exam window') }
  }
}

/**
 * Bring the main window back to the front.
 *
 * After submit / abandon the exam window closes, and it held fullscreen until then — the user faces a
 * main window covered by a black mask (the mask lifts only after the main window persists state), and
 * when exiting fullscreen that window easily stays behind. So closing the exam window also brings the
 * main window to the front: a handover saying "this is where to look next".
 */
function focusHostWindow(): void {
  const win = hostWindow()
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  win.moveTop()
}

/** Close the exam window (release this close first). reason is reported to the main window with exam:windowClosed */
export function closeExamWindow(reason: ExamCloseReason): void {
  const win = examWindow
  if (!win || win.isDestroyed()) return
  examAllowClose = true
  examCloseReason = reason
  win.close()
  // Bring the main window back only when "this session is over" (on the quit run the main window closes itself too)
  if (reason !== 'quit') focusHostWindow()
}

/**
 * Exam window IPC. Its own side (window.mojiNative.examGuest) can only send events, receive state, and
 * request fullscreen — **no channel writes exam data to disk**: writing always happens on the main
 * window side.
 *
 * Every entry must guard against two "already gone" states: window destroyed, webContents destroyed.
 * Messages still in flight at the close instant are normal; they must not throw in the main process.
 */
export function registerExamIpc(): void {
  /** This channel's semantics are "exam window → main window"; anything sent by another window is rejected */
  const fromExam = (sender: unknown): boolean => !!examWindow && !examWindow.isDestroyed() && sender === examWindow.webContents
  /** Main window → exam window one-shot commands; only the host window may send them */
  const fromHost = (sender: unknown): boolean => {
    const host = hostWindow()
    return !!host && !host.isDestroyed() && sender === host.webContents
  }

  // Main window: open the exam window (focus and return reused if already open)
  rpcMain.handle('exam:open', (_e, payload: unknown) => openExamWindow(payload))
  // Exam window actively fetches initial state (sync read, avoiding blank screens from cold-start timing races)
  rpcMain.handle('exam:getInitialState', () => examInitialState)

  // Main window → exam window: state push
  rpcMain.on('exam:push', (_e, payload: unknown) => sendToExam('exam:state', payload))

  // Main window → exam window: one-shot command (open-book material pick)
  rpcMain.on('exam:command', (event, payload: unknown) => {
    if (!fromHost(event.sender)) return
    sendToExam('exam:command', payload)
  })

  // Main window asks to close the exam window: already confirmed, no prompt again
  rpcMain.on('exam:close', () => closeExamWindow('host'))

  // Exam window → main window: events (start exam, answer, submit… the main process reads no field)
  rpcMain.on('exam:emit', (event, payload: unknown) => {
    if (!fromExam(event.sender)) return
    sendToHost('exam:windowEvent', payload)
  })

  // Exam UI confirms "can close" (abandon / submitted): after release it calls window.close() itself
  rpcMain.on('exam:allowClose', (event) => {
    if (!fromExam(event.sender)) return
    examAllowClose = true
  })

  // Fullscreen after exam start (pass false to exit fullscreen)
  rpcMain.on('exam:fullscreen', (event, on: unknown) => {
    if (!fromExam(event.sender)) return
    if (!examWindow || examWindow.isDestroyed()) return
    examWindow.setFullScreen(on === true)
  })

  // Crop handwritten answer image
  rpcMain.handle(
    'exam:cropImage',
    async (
      _event,
      payload: { imagePath: string; box: CropBoxInput; rotate?: number; sheetRotate?: number },
    ) => {
      if (!payload || !payload.imagePath || !payload.box) {
        return { ok: false, error: t('Missing imagePath or box parameter') }
      }
      return await cropExamAnswerImage(payload.imagePath, payload.box, payload.rotate, {
        sheetRotate: payload.sheetRotate,
      })
    },
  )

  // Crop pre-check red-box annotation
  rpcMain.handle(
    'exam:previewCrop',
    async (
      _event,
      payload: { imagePath: string; box: CropBoxInput; rotate?: number; sheetRotate?: number },
    ) => {
      if (!payload || !payload.imagePath || !payload.box) {
        return { ok: false, error: t('Missing imagePath or box parameter') }
      }
      return await previewExamCropBox(payload.imagePath, payload.box, {
        rotate: payload.rotate,
        sheetRotate: payload.sheetRotate,
      })
    },
  )

  // Rotate the whole answer sheet clockwise
  rpcMain.handle(
    'exam:rotateSheet',
    async (_event, payload: { imagePath: string; degrees: number }) => {
      if (!payload || !payload.imagePath) {
        return { ok: false, error: t('Missing imagePath parameter') }
      }
      return await rotateExamSheet(payload.imagePath, payload.degrees ?? 90)
    },
  )
}

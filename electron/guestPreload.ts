/**
 * The web guest's **minimal** preload script (completely different from the main window's preload.ts).
 * Does only four things:
 *
 * 1. Reports mouse pointer events verbatim to the main process (web:guest-input), so "events triggered
 *    inside the page" can bubble to the host: gestures like right-click swipe to switch tabs originally
 *    relied on DOM events in the document area; web tabs swallow these events into the guest process,
 *    breaking the gesture.
 * 2. Records "where the pointer last was" (page coordinate space). The custom context menu uses it to
 *    position itself: the params coordinates from the main-process `context-menu` event are not the same
 *    system as this page's CSS pixels (DPI scaling and viewport boundary reuse both shift them); only the
 *    page's own clientX/clientY match the menu layout coordinate space.
 * 3. Attaches `window.__unyraMenuPick(action)` to the page world, for the **custom context menu**
 *    (the menu is HTML injected into the page; see electron/app/webSession/guestMenu): clicking the menu
 *    can only send one action string back; nothing else.
 * 4. **Host-claimed keys**: the main process pushes the "currently registered host shortcut combo" down
 *    (unyra:host-keys); this script peeks first in window's **capture phase**: on a match,
 *    preventDefault + stopPropagation (the page cannot get the key), then reports the combo back to the
 *    main process to forward to the host.
 *
 * Why #4 does not use the main process's `before-input-event`: that path can see keys on the keyboard
 * too, but it is **async** — by the time the main process receives it, the page has already used the key;
 * and whether it fires depends on focus and embedding, so if it does not fire, "the host gets nothing,
 * with no error". Intercepting once synchronously in the page is the only position that guarantees
 * "page does not consume, host can receive", at the cost of one extra set lookup per key.
 *
 * Security posture (see will-attach-webview in electron/app/webSession): node is off, contextIsolation on
 * by default — the page world cannot reach this world's ipcRenderer.
 * #3 is the only seam where the page can actively send a message, so it deliberately accepts one string
 * only: the main process re-checks three ways — action allowlist + "this guest just opened a menu" +
 * wcId (see handleGuestMenuPick); at worst a forged page reloads / copies itself once. #2 only hands the
 * mouse position to the page's own menu script to read, granting no privilege. #4's key is just a fact
 * about "which key was pressed"; the main process re-checks the table against it.
 */
import { contextBridge, ipcRenderer } from 'electron'
import { canonicalComboOf, guestKeyPayloadOf, type GuestKeyPayload } from '../shared/keyForward'

/** Last pointer position (page CSS pixels, same space as clientX/clientY; t used to judge freshness) */
const pointer = { x: 0, y: 0, t: 0 }

const report = (type: string) => (raw: Event): void => {
  const e = raw as PointerEvent
  if (e.pointerType !== 'mouse') return
  pointer.x = e.clientX
  pointer.y = e.clientY
  pointer.t = Date.now()
  ipcRenderer.send('web:guest-input', {
    type,
    button: e.button,
    buttons: e.buttons,
    x: e.clientX,
    y: e.clientY,
  })
}

for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
  window.addEventListener(type, report(type), { capture: true, passive: true })
}

/* ---------- Host-claimed keys (see item 4 in the header) ---------- */

/** Shortcut combo currently registered by the host (normalized form; see shared/keyForward); whatever the main process pushes is taken as-is */
let hostCombos = new Set<string>()

ipcRenderer.on('unyra:host-keys', (_e, list: unknown) => {
  hostCombos = new Set(
    Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string' && !!x && x.length <= 40) : [],
  )
})

const shapeOf = (e: KeyboardEvent): { key: string; control: boolean; alt: boolean; shift: boolean; meta: boolean } => ({
  key: e.key,
  control: e.ctrlKey,
  alt: e.altKey,
  shift: e.shiftKey,
  meta: e.metaKey,
})

/**
 * Keys already claimed by the host and not yet released (recorded by physical key code/key as the
 * **combo at press time**).
 *
 * Why this ledger exists: modifier state on keyup may differ from keydown. The classic failure: hold
 * Ctrl and press S, release Ctrl before S — when S's keyup arrives here, ctrlKey is already false, the
 * computed combo is `S`, not in the table, and the keyup is never sent; on the host side that combo
 * stays forever in "held" state (the shortcut module dedupes by active), so this shortcut never fires
 * again, with no error. Random mashing most easily hits this.
 * So on release we do not match; we look up this ledger and report the press-time combo verbatim.
 */
const heldKeys = new Map<string, GuestKeyPayload>()

/** Physical key identity: code is most reliable (unaffected by Shift); fall back to key */
const keyIdOf = (e: KeyboardEvent): string => e.code || e.key

const intercept = (type: 'keydown' | 'keyup') => (raw: Event): void => {
  const e = raw as KeyboardEvent
  /*
   * Keys during IME composition do not count as shortcuts. But only the "bare key" class is let through:
   * letters pressed during composition are not in the forward table anyway, and it is not worth eating
   * Ctrl+S along with them — the old behavior was "skip everything while composing", so an unfinished
   * IME composition state in the page (random mashing most easily leaves one) silently disabled all
   * shortcuts until the composition was cancelled.
   */
  if (e.isComposing && !e.ctrlKey && !e.altKey && !e.metaKey) return

  if (type === 'keyup') {
    const id = keyIdOf(e)
    const down = heldKeys.get(id)
    if (down) {
      heldKeys.delete(id)
      // The release also goes outside the page: this key was claimed by the host to begin with; the keyup must be swallowed together to make a pair
      e.preventDefault()
      e.stopImmediatePropagation()
      ipcRenderer.send('unyra:guest-key', { ...down, type: 'keyup' })
      return
    }
  }

  const combo = canonicalComboOf(shapeOf(e))
  if (!combo || !hostCombos.has(combo)) return
  if (type === 'keydown') {
    /*
     * The page must not see this key anymore: claimed by the host (copy/paste/select-all combos do not
     * enter this table; see shortcuts). Use stopImmediatePropagation rather than stopPropagation: the
     * latter only blocks "inner nodes", and capture listeners registered later on the same window still
     * receive it (tested: the page can still see Ctrl+S in the window capture phase).
     */
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  const payload = guestKeyPayloadOf(shapeOf(e), type)
  if (!payload) return
  if (type === 'keydown') heldKeys.set(keyIdOf(e), payload)
  ipcRenderer.send('unyra:guest-key', payload)
}

for (const type of ['keydown', 'keyup'] as const) {
  // Capture phase + registered before page scripts: the page's own listeners never get it
  window.addEventListener(type, intercept(type), { capture: true })
}

/* ---------- Double-tap bare modifiers (Shift / Control) ---------- */

/**
 * These two interactions are **not shortcuts** (no combo string, cannot enter the forward table above):
 * "double-tap Shift opens the Vim command line" and "double-tap Ctrl opens the node universe overlay"
 * have historically been counted by the consumer itself listening to keydown on window and measuring
 * the gap between the two. Once focus enters the guest, those bare Shift / Ctrl presses are all eaten by
 * the page, the host receives no keydown at all, and both go dead together.
 *
 * The counting is done here (rather than handing bare modifiers to the host to count): only the guest
 * sees every key pressed in the page, so only it knows "was the user typing uppercase letters between
 * the two Shift presses". Handing it to the host would produce misfires like "typing two uppercase
 * letters in a web search box pops the command panel". The criterion matches the consumer's original
 * implementation: no other key between the two presses, 50–400 ms, and not a long-press repeat.
 */
const TAP_MIN_MS = 50
const TAP_MAX_MS = 400
/** Time of the last standalone Shift / Control press (0 = no "first press" waiting) */
const lastTap: Record<'Shift' | 'Control', number> = { Shift: 0, Control: 0 }
/** Another key / modifier was pressed between this pair: this pair is invalidated */
let tapDirty = false

window.addEventListener(
  'keydown',
  (raw: Event): void => {
    const e = raw as KeyboardEvent
    /*
     * "Standalone press" must be judged by whether **other** modifiers are held: in the keydown that
     * presses Control, ctrlKey is already true (the pressed key itself counts); judging literally would
     * treat every Ctrl as a combo key.
     */
    const soloShift = e.key === 'Shift' && !e.ctrlKey && !e.altKey && !e.metaKey
    const soloControl = e.key === 'Control' && !e.altKey && !e.metaKey && !e.shiftKey
    if (soloShift || soloControl) {
      const kind = soloShift ? 'Shift' : 'Control'
      if (e.repeat) return
      const now = performance.now()
      const prev = lastTap[kind]
      if (!tapDirty && prev && now - prev >= TAP_MIN_MS && now - prev <= TAP_MAX_MS) {
        lastTap[kind] = 0
        tapDirty = false
        ipcRenderer.send('unyra:guest-double-mod', kind)
        return
      }
      lastTap[kind] = now
      /*
       * When recording the "first press", the invalidation flag must be cleared at the same time:
       * otherwise, once some other key slipped in between, tapDirty stays true forever and no later
       * double-tap triggers — that is how "random mashing breaks it entirely" happens (only resetting
       * tidy on successful trigger is not enough).
       */
      tapDirty = false
      return
    }
    // Another key slipped in (including combos like Shift+A / Ctrl+C, arrow keys, typing) → this pair is invalidated
    tapDirty = true
    lastTap.Shift = 0
    lastTap.Control = 0
  },
  { capture: true },
)

/*
 * Page loses focus (tab switch, navigation, destroyed): held keys will never get their keyup. If the
 * ledger is not cleared, that combo on the host side stays forever in "held" state — the shortcut
 * module dedupes by active, so the feature stops responding from then on, with no error.
 */
window.addEventListener('blur', () => {
  heldKeys.clear()
  lastTap.Shift = 0
  lastTap.Control = 0
  tapDirty = false
})

/*
 * Registration: the main process thus knows "this guest's keys are intercepted in-page by preload",
 * and stops forwarding via before-input-event (both active at once would make the host process the same
 * key twice).
 */
ipcRenderer.send('unyra:guest-ready')

const pick = (action: string): void => {
  if (typeof action === 'string' && action) ipcRenderer.send('web:guestMenuPick', action)
}

/**
 * Selection report (for plugins subscribing to page:selection): called by the in-page selection
 * script. Passes only text / occurrence index / rectangle, no executable content.
 */
const reportSelection = (p: unknown): void => {
  if (!p || typeof p !== 'object') return
  const raw = p as Record<string, unknown>
  if (typeof raw.text !== 'string' || !raw.text.trim()) return
  ipcRenderer.send('web:selection-report', {
    text: raw.text.slice(0, 4000),
    term: typeof raw.term === 'string' ? raw.term.slice(0, 4000) : raw.text.slice(0, 4000),
    occurrence: typeof raw.occurrence === 'number' && raw.occurrence > 0 ? Math.floor(raw.occurrence) : 0,
    rect: raw.rect && typeof raw.rect === 'object' ? raw.rect : null,
  })
}

/** Buttons on annotation cards (built-in note edit / plugin action): returns only three strings */
const markAction = (owner: unknown, markId: unknown, actionId: unknown): void => {
  if (typeof owner !== 'string' || !owner) return
  if (typeof markId !== 'string' || !markId) return
  if (typeof actionId !== 'string' || !actionId) return
  ipcRenderer.send('web:mark-action', { owner, markId, actionId })
}

const readPointer = (): { x: number; y: number; t: number } => ({ ...pointer })

/** Guest marker hover/leave relay (host renders the shared GlossPanel tip; the guest only reports geometry) */
const markHover = (owner: unknown, markId: unknown, rect: unknown): void => {
  if (typeof owner !== 'string' || !owner) return
  if (typeof markId !== 'string' || !markId) return
  if (!rect || typeof rect !== 'object') return
  const r = rect as Record<string, unknown>
  const left = Number(r.left)
  const top = Number(r.top)
  const width = Number(r.width)
  const height = Number(r.height)
  if (![left, top, width, height].every(Number.isFinite)) return
  ipcRenderer.send('web:mark-hover', { owner, markId, rect: { left, top, width, height } })
}

const markLeave = (owner: unknown, markId: unknown): void => {
  if (typeof owner !== 'string' || !owner) return
  if (typeof markId !== 'string' || !markId) return
  ipcRenderer.send('web:mark-leave', { owner, markId })
}

/** Host-rendered browse-layer selection snapshot relay */
const reportBrowseDismiss = (): void => {
  ipcRenderer.send('web:browse-dismiss')
}

const reportBrowseSelection = (raw: unknown): void => {
  if (raw === null) {
    ipcRenderer.send('web:browse-selection', null)
    return
  }
  if (!raw || typeof raw !== 'object') return
  const p = raw as Record<string, unknown>
  const text = typeof p.text === 'string' ? p.text : ''
  if (!text.trim()) return
  const term = typeof p.term === 'string' && p.term.trim() ? p.term : text
  const occurrence = typeof p.occurrence === 'number' && p.occurrence >= 0 ? p.occurrence : 0
  const start = typeof p.start === 'number' && Number.isFinite(p.start) && p.start >= 0 ? Math.floor(p.start) : undefined
  const end = typeof p.end === 'number' && Number.isFinite(p.end) && start !== undefined && p.end > start ? Math.floor(p.end) : undefined
  const r = p.rect && typeof p.rect === 'object' ? (p.rect as Record<string, unknown>) : null
  if (!r) return
  const left = Number(r.left)
  const top = Number(r.top)
  const width = Number(r.width)
  const height = Number(r.height)
  if (![left, top, width, height].every(Number.isFinite)) return
  ipcRenderer.send('web:browse-selection', {
    text,
    term,
    occurrence,
    ...(start !== undefined && end !== undefined ? { start, end } : {}),
    rect: { left, top, width, height },
  })
}

try {
  contextBridge.exposeInMainWorld('__unyraMenuPick', pick)
  contextBridge.exposeInMainWorld('__unyraPointer', readPointer)
  contextBridge.exposeInMainWorld('__unyraReportSelection', reportSelection)
  contextBridge.exposeInMainWorld('__unyraMarkAction', markAction)
  contextBridge.exposeInMainWorld('__unyraMarkHover', markHover)
  contextBridge.exposeInMainWorld('__unyraMarkLeave', markLeave)
  contextBridge.exposeInMainWorld('__unyraReportBrowseSelection', reportBrowseSelection)
  contextBridge.exposeInMainWorld('__unyraReportBrowseDismiss', reportBrowseDismiss)
} catch {
  // When contextIsolation is off, contextBridge is unavailable: the page world and this world are the same, so attach directly
  const w = window as unknown as {
    __unyraMenuPick?: typeof pick
    __unyraPointer?: typeof readPointer
    __unyraReportSelection?: typeof reportSelection
    __unyraMarkAction?: typeof markAction
    __unyraMarkHover?: typeof markHover
    __unyraMarkLeave?: typeof markLeave
    __unyraReportBrowseSelection?: typeof reportBrowseSelection
    __unyraReportBrowseDismiss?: typeof reportBrowseDismiss
  }
  w.__unyraMenuPick = pick
  w.__unyraPointer = readPointer
  w.__unyraReportSelection = reportSelection
  w.__unyraMarkAction = markAction
  w.__unyraMarkHover = markHover
  w.__unyraMarkLeave = markLeave
  w.__unyraReportBrowseSelection = reportBrowseSelection
  w.__unyraReportBrowseDismiss = reportBrowseDismiss
}

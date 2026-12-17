/**
 * webview event surface: guest pointer-event bridge (electron/guestPreload reports → validated →
 * forwarded to main window), new-window interception, context menu (injected custom-drawn; see
 * ./guestMenu), before-input-event shortcut forwarding.
 */
import { rpcMain } from '../../rpc/main'
import { ipcMain, shell, webContents, type WebContents } from 'electron'
import { canOpenExternal } from '../../link-core'
import { BUILTIN_FORWARD_COMBOS, canonicalComboOf, guestKeyPayloadOf, normalizeForwardList } from '../../../shared/keyForward'
import { mainWindow } from '../mainWindow'
import { handleGuestMenuPick, injectSelectionWatcher, openGuestMenu, setPluginSelectionItems } from './guestMenu'

/**
 * App shortcuts that must work even when focus is in the page (the guest process eats the keys and the
 * host's keydown cannot receive them; see the forwarding in before-input-event) — the list is **not
 * hardcoded in the main process**: the host pushes the "currently actually registered bindings" (see
 * web:forward-keys, renderer useGuestKeyBridge). When the user rebinds or switches the focused tab, the
 * forwarded set changes with it; the main process only compares. Copy / paste / select-all combos never
 * enter this table (blocked by the shortcut module's occupancy table), so the page's own edit keys are
 * not taken.
 */
let forwardCombos = new Set<string>()

/**
 * Guests (wcId) that have already connected "in-page interception". The preload reports after startup
 * (unyra:guest-ready).
 *
 * For reported guests, keys are intercepted synchronously in the capture phase by the in-page preload
 * and reported up (see guestPreload); those not reported (preload not loaded, or the ready message has
 * not arrived) fall back to before-input-event forwarding. Both active at once would make the host
 * execute the same key twice, so exactly one must apply.
 */
const preloadAlive = new Set<number>()

/** Combos the guest should intercept right now (normalized form): shared with the key judgment table (see activeCombos) */
function hostKeyList(): string[] {
  return [...activeCombos()]
}

/** Push the combo table to all web guests. Push again on rebind and guest ready — without it the preload does not know what to intercept */
function pushHostKeys(): void {
  const list = hostKeyList()
  for (const c of webContents.getAllWebContents()) {
    if (c.getType() !== 'webview' || c.isDestroyed()) continue
    c.send('unyra:host-keys', list)
  }
}

/** Forwarded set pushed by the host (see rpcMain.on('web:forward-keys')) */
function setForwardCombos(list: unknown): void {
  forwardCombos = new Set(normalizeForwardList(list))
  pushHostKeys()
}

/**
 * Combos to intercept at this moment.
 *
 * When the host-pushed table is empty, use the fallback table (see BUILTIN_FORWARD_COMBOS in
 * shared/keyForward). "Empty" has two origins: the renderer just attached and pushed once before any
 * binding was registered (pushing []; waiting for it to fill in would require the user to open some tab
 * to trigger a re-push), or the upstream chain never worked. Both show as "no shortcut works in web
 * tabs", with no error — the fallback keeps at least the most common few working.
 */
function activeCombos(): Set<string> {
  return forwardCombos.size ? forwardCombos : new Set(BUILTIN_FORWARD_COMBOS)
}

/** Track horizontal displacement after right-button down (wcId → start x and whether "swiped" already): a swiped right-click does not pop the menu */
const markDrag = new Map<number, { x0: number; moved: boolean }>()

/**
 * Guest pointer-event report (see electron/guestPreload): after shape validation, forward verbatim to
 * the main window; the renderer synthesizes a bubbling PointerEvent on the corresponding <webview>
 * element — "events triggered in the page bubble to the host" goes through this path (so right-swipe
 * tab-switch gestures work in web tabs). The preload only reports and does not hand ipcRenderer to the
 * page world (under contextIsolation the page cannot reach it; the only outward seam is the menu
 * callback `__unyraMenuPick`; see guestMenu), so this channel's attack surface is only "forged pointer
 * events", and a forgery can at most make a gesture move.
 */
export function registerGuestInputIpc(): void {
  ipcMain.on('web:guest-input', (e, raw: unknown) => {
    const p = raw as Partial<Record<'type' | 'x' | 'y' | 'button' | 'buttons', unknown>> | null
    if (!p || typeof p !== 'object') return
    const type = p.type
    if (type !== 'pointerdown' && type !== 'pointermove' && type !== 'pointerup') return
    const { x, y, button, buttons } = p
    if (typeof x !== 'number' || typeof y !== 'number' || typeof button !== 'number' || typeof buttons !== 'number') return
    // Right-click ledger: swipe judgment recorded here — the menu pops here, and only this side knows whether it was just a gesture
    if (type === 'pointerdown' && button === 2) markDrag.set(e.sender.id, { x0: x, moved: false })
    else if (type === 'pointermove' && button === 2) {
      const d = markDrag.get(e.sender.id)
      if (d && Math.abs(x - d.x0) >= 4) d.moved = true
    }
    // Record down / up only: one drag yields hundreds of move events; logging them would only wash out the few useful lines
    const win = mainWindow()
    if (!win) return
    win.webContents.send('web:guest-input', { type, x, y, button, buttons, wcId: e.sender.id })
  })

  /*
   * An item was clicked in the injected custom context menu (reported via electron/guestPreload's
   * contextBridge). The page world can send only one action string; re-checking happens in
   * handleGuestMenuPick: action-name allowlist + "this guest really just opened a menu" + everything acts
   * on e.sender itself only.
   */
  ipcMain.on('web:guestMenuPick', (e, action: unknown) => handleGuestMenuPick(e.sender, action))

  /*
   * Selection report (guestPreload → here → renderer): for plugins subscribing to page:selection. The
   * page world can forge it, but a forgery yields only "a text snippet + a rectangle"; the renderer
   * passes it to plugins as a read-only fact and takes no privileged action from it.
   */
  ipcMain.on('web:selection-report', (e, raw: unknown) => {
    const p = raw as Partial<Record<'text' | 'term' | 'occurrence' | 'rect', unknown>> | null
    if (!p || typeof p !== 'object') return
    if (typeof p.text !== 'string' || !p.text) return
    const rect = p.rect as Partial<Record<'left' | 'top' | 'width' | 'height', unknown>> | null
    const nums = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
    const win = mainWindow()
    if (!win) return
    win.webContents.send('web:selection-change', {
      wcId: e.sender.id,
      text: p.text,
      term: typeof p.term === 'string' && p.term ? p.term : p.text,
      occurrence: nums(p.occurrence),
      rect: {
        left: nums(rect?.left),
        top: nums(rect?.top),
        width: nums(rect?.width),
        height: nums(rect?.height),
      },
    })
  })

  /*
   * Buttons on annotation cards (injected script → guestPreload → here → renderer). The built-in note
   * "edit" goes through the same path; plugin callbacks are distinguished by the owner prefix. All
   * three fields are used only to "find the matching callback in the registry"; dropped if not found.
   */
  ipcMain.on('web:mark-action', (e, raw: unknown) => {
    const p = raw as Partial<Record<'owner' | 'markId' | 'actionId', unknown>> | null
    if (!p || typeof p !== 'object') return
    if (typeof p.owner !== 'string' || typeof p.markId !== 'string' || typeof p.actionId !== 'string') return
    if (!p.owner.startsWith('plugin:') && p.owner !== 'builtin') return
    if (p.markId.length > 400 || p.actionId.length > 100) return
    const win = mainWindow()
    if (!win) return
    win.webContents.send('web:mark-action', {
      wcId: e.sender.id,
      owner: p.owner,
      markId: p.markId,
      actionId: p.actionId,
    })
  })

  /* Guest mark hover / leave: geometry only, used by the host to place the shared GlossPanel tip over a webview mark */
  ipcMain.on('web:mark-hover', (e, raw: unknown) => {
    const p = raw as Partial<Record<'owner' | 'markId' | 'rect', unknown>> | null
    if (!p || typeof p !== 'object') return
    if (typeof p.owner !== 'string' || typeof p.markId !== 'string') return
    if (p.owner !== 'builtin' && !p.owner.startsWith('plugin:')) return
    if (p.markId.length > 400) return
    const r = p.rect && typeof p.rect === 'object' ? (p.rect as Record<string, unknown>) : null
    if (!r) return
    const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
    const left = num(r.left)
    const top = num(r.top)
    const width = num(r.width)
    const height = num(r.height)
    const win = mainWindow()
    if (!win) return
    win.webContents.send('web:mark-hover', {
      wcId: e.sender.id,
      owner: p.owner,
      markId: p.markId,
      rect: { left, top, width, height },
    })
  })
  ipcMain.on('web:browse-selection', (e, raw: unknown) => {
    let selection: unknown = null
    if (raw !== null && raw !== undefined) {
      if (typeof raw !== 'object') return
      const p = raw as Record<string, unknown>
      const text = typeof p.text === 'string' ? p.text : ''
      if (!text.trim()) return
      const term = typeof p.term === 'string' && p.term.trim() ? p.term : text
      const occurrence = typeof p.occurrence === 'number' && Number.isFinite(p.occurrence) && p.occurrence >= 0 ? Math.floor(p.occurrence) : 0
      const r = p.rect && typeof p.rect === 'object' ? (p.rect as Record<string, unknown>) : null
      if (!r) return
      const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
      selection = {
        text,
        term,
        occurrence,
        ...(typeof p.start === 'number' && Number.isFinite(p.start) && p.start >= 0 ? { start: Math.floor(p.start) } : {}),
        ...(typeof p.end === 'number' && Number.isFinite(p.end) ? { end: Math.floor(p.end) } : {}),
        rect: { left: num(r.left), top: num(r.top), width: num(r.width), height: num(r.height) },
      }
    }
    const win = mainWindow()
    if (!win) return
    win.webContents.send('web:browse-selection', { wcId: e.sender.id, selection })
  })

  ipcMain.on('web:browse-dismiss', (e) => {
    const win = mainWindow()
    if (!win) return
    win.webContents.send('web:browse-dismiss', { wcId: e.sender.id })
  })

  ipcMain.on('web:mark-leave', (e, raw: unknown) => {
    const p = raw as Partial<Record<'owner' | 'markId', unknown>> | null
    if (!p || typeof p !== 'object') return
    if (typeof p.owner !== 'string' || typeof p.markId !== 'string') return
    if (p.owner !== 'builtin' && !p.owner.startsWith('plugin:')) return
    if (p.markId.length > 400) return
    const win = mainWindow()
    if (!win) return
    win.webContents.send('web:mark-leave', {
      wcId: e.sender.id,
      owner: p.owner,
      markId: p.markId,
    })
  })

  /*
   * Plugin-contributed selection-menu items (renderer → main process): the menu is drawn in the guest and
   * can only be re-injected from here. Pure data only (action name / label / SVG string), truncated to
   * caps, so one plugin cannot blow up the menu.
   */
  rpcMain.on('web:plugin-selection-items', (_e, raw: unknown) => {
    if (!Array.isArray(raw)) return
    const items = raw
      .filter((it): it is Record<string, unknown> => !!it && typeof it === 'object')
      .map((it) => ({
        action: String(it.action ?? '').slice(0, 160),
        label: String(it.label ?? '').slice(0, 40),
        icon: typeof it.icon === 'string' ? it.icon.slice(0, 4000) : undefined,
        shortOnly: it.shortOnly === true,
      }))
      .filter((it) => it.action.startsWith('plugin:') && it.label)
      .slice(0, 8)
    setPluginSelectionItems(items)
  })

  /*
   * The host's "these combos belong to me" list: modifier combo strings (normalized form like
   * Ctrl+Shift+K), computed from the shortcut module's **currently actually registered** bindings and
   * re-pushed on rebind. Strings stored and compared only; no execution capability — forging this at most
   * withholds a few keys from the web page in the main process.
   */
  rpcMain.on('web:forward-keys', (_e, list: unknown) => setForwardCombos(list))

  /*
   * The guest's preload is up (electron/guestPreload): record it, send the combo table back to it, and
   * from this moment stop forwarding via before-input-event (see the preloadAlive note).
   */
  ipcMain.on('unyra:guest-ready', (e) => {
    preloadAlive.add(e.sender.id)
    e.sender.send('unyra:host-keys', hostKeyList())
  })

  /*
   * Host keys intercepted in the page (electron/guestPreload → unyra:guest-key). Accept only combos
   * with a valid shape that **are really in the current forward table**: the preload already checked the
   * table once; this second check exists because the possibility of the page world forging IPC must be
   * designed as "present" — even if forgery succeeds, it can only make the host run a feature already in
   * the shortcut table that the user could press themselves.
   */
  ipcMain.on('unyra:guest-key', (_e, raw: unknown) => {
    const p = raw as Partial<Record<'type' | 'key' | 'ctrl' | 'alt' | 'shift' | 'meta', unknown>> | null
    if (!p || typeof p !== 'object') return
    if (p.type !== 'keydown' && p.type !== 'keyup') return
    if (typeof p.key !== 'string' || !p.key || p.key.length > 24) return
    const combo = canonicalComboOf({
      key: p.key,
      control: !!p.ctrl,
      alt: !!p.alt,
      shift: !!p.shift,
      meta: !!p.meta,
    })
    if (!combo || !activeCombos().has(combo)) return
    const payload = guestKeyPayloadOf(
      { key: p.key, control: !!p.ctrl, alt: !!p.alt, shift: !!p.shift, meta: !!p.meta },
      p.type,
    )
    if (!payload) return
    const win = mainWindow()
    if (!win) return
    win.webContents.send('web:guest-key', payload)
  })

  /*
   * "Double-tapped bare Shift / Control" counted in the page (electron/guestPreload): these two
   * interactions are not shortcuts with no combo string, and rely on this one semantic message. Only
   * these two key names are accepted — any other value is dropped; a page forgery can at most make the
   * host pop a panel it could pop anyway.
   */
  ipcMain.on('unyra:guest-double-mod', (_e, kind: unknown) => {
    if (kind !== 'Shift' && kind !== 'Control') return
    const win = mainWindow()
    if (!win) return
    win.webContents.send('web:guest-double-mod', kind)
  })
}

/** Three event wirings after tab attach: new-window interception / injected context menu / shortcut forwarding (assembly entry called in order) */
export function attachGuestEventHandlers(contents: WebContents): void {
  // wcIds are recycled: without cleanup, a new guest that failed to report preload could be treated as "already taken over" by the same id
  // and skip the before-input-event fallback, making the whole keyboard go dead
  const wcId = contents.id
  contents.once('destroyed', () => {
    preloadAlive.delete(wcId)
    markDrag.delete(wcId)
    // When the tab closes, held keys can never send keyup: let the host finish off all "held" states,
    // otherwise that combo counts as held forever in the shortcut module and stops responding afterward
    mainWindow()?.webContents.send('web:guest-reset-keys', wcId)
  })
  // Same on page navigation (one press cannot cross a navigation)
  contents.on('did-start-navigation', () => {
    mainWindow()?.webContents.send('web:guest-reset-keys', wcId)
  })
  // The web page wants a new window: never open a native window — http(s) becomes a new in-app web tab, mailto goes to the system,
  // the rest (data:, blob:…) are rejected outright
  contents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('mailto:')) void shell.openExternal(url)
    else if (canOpenExternal(url)) mainWindow()?.webContents.send('web:openTab', url, contents.id)
    return { action: 'deny' }
  })

  /*
   * Guest context menu: **injected and custom-drawn** (see ./guestMenu), no longer a native Menu. The
   * native menu is drawn by the system with no parameters for width or corner radius, while the product
   * wants a fixed 300px square corners; the injected HTML lives in the page's own layer, sits above web
   * content, and controls its own geometry. Copy / paste / inspect act on this guest in the click
   * callback (the click comes back via guestPreload). Right-swipe is the tab-switch gesture (the
   * renderer handles it in the document area; the event comes up via web:guest-input): do not pop the
   * menu after a swipe, otherwise a menu appears on every swipe.
   */
  /*
   * Selection menu: floats above the selection once text is selected (no longer stuffed into the
   * context menu); dismissed on Esc / click elsewhere / scroll. Injected once per page; navigation
   * swaps the document, so dom-ready adds another copy each time (the script dedupes internally).
   */
  contents.on('dom-ready', () => injectSelectionWatcher(contents))

  contents.on('context-menu', (e2, params) => {
    e2.preventDefault()
    const d = markDrag.get(contents.id)
    markDrag.delete(contents.id)
    if (d?.moved) return

    openGuestMenu(contents, {
      x: params.x,
      y: params.y,
      selectionText: (params.selectionText ?? '').trim(),
      canCopy: params.editFlags.canCopy,
      canPaste: params.editFlags.canPaste,
    })
  })

  contents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' && input.type !== 'keyUp') return
    // Accept only combos really in the table: the table is pushed by the host (see web:forward-keys) and synced on rebind;
    // use the fallback table until the host pushes (see activeCombos), so a broken upstream chain does not show as a fully dead keyboard
    const combo = canonicalComboOf(input)
    const hit = !!combo && activeCombos().has(combo)
    if (!combo || !hit) return
    /*
     * Guests taken over by preload: **do not forward or preventDefault here**. The in-page capture
     * listener is the moment "the page has not used the key yet"; forwarding again here would execute the
     * same key twice. This branch is kept only as fallback for two cases: preload not loaded (no ready
     * report arrives) or the ready report has not been delivered yet.
     */
    if (preloadAlive.has(contents.id)) return
    if (input.type === 'keyDown') e.preventDefault()
    const payload = guestKeyPayloadOf(input, input.type === 'keyDown' ? 'keydown' : 'keyup')
    if (!payload) return
    const win = mainWindow()
    if (!win) return
    win.webContents.send('web:guest-key', payload)
  })
}

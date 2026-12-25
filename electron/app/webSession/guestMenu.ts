/**
 * The **host side** of the web context menu: remembers this right-click's scene, injects the
 * menu into the guest page, and catches the action after the click.
 *
 * The menu's geometry spec (fixed 300px, square corners) and script live in shared/webMenu —
 * pure functions there, run directly by tests; here only electron-only matters are handled:
 * translated labels (i18n), executeJavaScript, and actions like copy / paste / inspect element
 * / translation dispatch that must act on the guest WebContents.
 *
 * Why not pop a native menu: `Menu.popup` is drawn by the system, with no usable parameters
 * for width or corner radius. The product wants a fixed 300px, square corners, so it must be
 * drawn itself. The injected HTML hangs on the page's own layer and can hold down the web content.
 */
import { webContents, type WebContents } from 'electron'
import { mainWindow } from '../mainWindow'
import { t } from '../../i18n'
import { currentThemeIsDark } from '../../storage/settings'
import type { WebTranslatePayload } from '../../../shared/ipc'
import {
  buildGuestMenuNodes,
  buildGuestMenuScript,
  type GuestMenuAction,
  type GuestMenuLabels,
} from '../../../shared/webMenu'
import { yieldDebuggerToDevtools } from './sessionCdp'
import { buildSelectionWatcherScript, type SelectionMenuExtra, type WebAnnotAction, type WebSelectionPayload } from '../../../shared/webMarks'

/** Scene of one right click: menu position, selected text, edit capability; "who this guest is" is recorded by wcId */
export interface GuestMenuContext {
  x: number
  y: number
  selectionText: string
  canCopy: boolean
  canPaste: boolean
  /** Selection taken in place when the menu opens (clicking the menu clears the selection, so it cannot wait until click to take) */
  sel?: { text: string; term: string; occurrence: number } | null
}

const contexts = new Map<number, GuestMenuContext>()

const ACTIONS = new Set<string>([
  'copy',
  'paste',
  'reload',
  'inspect',
  'translate:selection:fast',
  'translate:selection:ai',
  'translate:page:fast',
  'translate:page:ai',
  'translate:toggle',
  'translate:clear',
  'selection:mark',
  'selection:note',
  'selection:learn',
  'makeNode',
])

function labels(): GuestMenuLabels {
  return {
    translateSelection: t('Translate selection'),
    mark: t('Highlight'),
    note: t('Annotate'),
    learn: t('Explain'),
    fastSelection: t('Fast translation (free shared)'),
    aiSelection: t('AI deep translation'),
    copy: t('Copy'),
    paste: t('Paste'),
    translatePage: t('Bilingual page translation'),
    fastPage: t('Fast bilingual translation (free shared)'),
    aiPage: t('AI deep bilingual translation'),
    toggleBilingual: t('Hide / show bilingual view'),
    clearPage: t('Clear page translation'),
    reload: t('Refresh'),
    makeNode: t('Create node'),
    inspect: t('Inspect element'),
  }
}

/** Remember this right click's scene (coordinates and selected text are used when picking a menu item) */
export function rememberMenu(wcId: number, ctx: GuestMenuContext): void {
  contexts.set(wcId, ctx)
}

/** Draw the menu into the guest page. Injection fails while the page is navigating / crashed; stay silent (the next right click still works) */
export function openGuestMenu(contents: WebContents, ctx: GuestMenuContext): void {
  rememberMenu(contents.id, ctx)
  const script = buildGuestMenuScript({
    nodes: buildGuestMenuNodes(
      { hasSelection: ctx.selectionText.length > 0, canCopy: ctx.canCopy, canPaste: ctx.canPaste },
      labels(),
    ),
    x: ctx.x,
    y: ctx.y,
    dark: currentThemeIsDark(),
  })
  void contents.executeJavaScript(script, true).catch(() => {})
}

/**
 * Selection watcher: injected once per guest (after dom-ready). The guest watcher only measures
 * the selection and reports it through preload; the React browse layer renders the one shared
 * selection menu on the host (same component as document / PDF / local files). The guest still
 * owns selection-change reports and number-key relaying while the host menu is active.
 */
export function injectSelectionWatcher(contents: WebContents): void {
  const l = labels()
  void contents
    .executeJavaScript(
      buildSelectionWatcherScript(
        { mark: l.mark, note: l.note, understand: l.learn },
        { dark: currentThemeIsDark(), extra: pluginSelectionItems, hostMenu: true },
      ),
      true,
    )
    .catch(() => {})
}

/**
 * Selection menu items contributed by plugins: pushed up from the render layer (see
 * web:plugin-selection-items in sessionEvents). Held in the main process because the menu is
 * drawn in the guest page and injected from here — each render-layer change triggers a reinjection
 * here.
 */
let pluginSelectionItems: SelectionMenuExtra[] = []

export function setPluginSelectionItems(items: SelectionMenuExtra[]): void {
  pluginSelectionItems = items
  // Already-open pages: update only the plugin items (the script early-returns itself, no listener reinstalled)
  for (const c of webContents.getAllWebContents()) {
    if (c.getType() !== 'webview' || c.isDestroyed()) continue
    injectSelectionWatcher(c)
  }
}

function translate(contents: WebContents, ctx: GuestMenuContext, mode: 'selection' | 'page', engine: 'fast' | 'ai'): void {
  mainWindow()?.webContents.send('web:translate', {
    wcId: contents.id,
    mode,
    engine,
    ...(mode === 'selection' ? { text: ctx.selectionText, x: ctx.x, y: ctx.y } : {}),
  } satisfies WebTranslatePayload)
}

/**
 * The selection menu's three items → in-page annotation actions. They **do not go through the
 * context menu** (no contexts scene), so they take a separate path: action names still go
 * through the whitelist, the selection is read back from the page-cached `window.__unyraPickSel`,
 * and only the one within 5 seconds is accepted (dropped after expiry) — a page faking it can
 * only fake the just-now moment.
 */
const SELECTION_ACTIONS: Record<string, WebAnnotAction> = {
  'selection:mark': 'mark',
  'selection:note': 'note',
  'selection:learn': 'understand',
}

function pickSelection(sender: WebContents, action: string): void {
  void sender
    .executeJavaScript(
      '(window.__unyraPickSel && (Date.now() - (window.__unyraPickSel.at || 0)) < 5000) ? window.__unyraPickSel : null',
      true,
    )
    .then((raw) => {
      const sel = raw as { text?: string; term?: string; occurrence?: number; start?: number; end?: number; body?: string } | null
      if (!sel || typeof sel.text !== 'string') return
      // One shot, one use: cleared once read, the same selection cannot be triggered twice
      void sender.executeJavaScript('window.__unyraPickSel = null', true).catch(() => {})
      // Plugin item action names (plugin:<uuid>:<id>) are carried back as-is; the three built-ins are replaced with annotation actions
      const resolved = SELECTION_ACTIONS[action] ?? action
      mainWindow()?.webContents.send('web:selection', {
        wcId: sender.id,
        action: resolved,
        text: sel.text,
        term: typeof sel.term === 'string' && sel.term ? sel.term : sel.text,
        occurrence: typeof sel.occurrence === 'number' && sel.occurrence > 0 ? sel.occurrence : 0,
        ...(typeof sel.body === 'string' && sel.body.trim() ? { body: sel.body.trim() } : {}),
        ...(typeof sel.start === 'number' && typeof sel.end === 'number' ? { start: sel.start, end: sel.end } : {}),
      } satisfies WebSelectionPayload)
    })
    .catch(() => {})
}

/**
 * The page picked a menu item (reported by the contextBridge in electron/guestPreload).
 *
 * Context-menu actions accept only "the menu was just opened on this guest" (scene in
 * contexts); the selection menu's five items go through pickSelection separately (it has no
 * right-click scene). Action names always go through the whitelist, and always act on the
 * **WebContents that sent the message** — a page cannot forge an action effective on others.
 */
export function handleGuestMenuPick(sender: WebContents, action: unknown): void {
  if (typeof action !== 'string') return
  // Plugin-contributed items: action names are plugin:<uuid>:<id>; the whitelist cannot reach specific plugins, only the prefix is recognized
  if (action.startsWith('plugin:')) {
    pickSelection(sender, action)
    return
  }
  if (!ACTIONS.has(action)) return
  if (SELECTION_ACTIONS[action]) {
    pickSelection(sender, action)
    return
  }
  const ctx = contexts.get(sender.id)
  if (!ctx) return
  contexts.delete(sender.id)

  switch (action as GuestMenuAction) {
    case 'copy':
      sender.copy()
      return
    case 'paste':
      sender.paste()
      return
    case 'reload':
      sender.reload()
      return
    case 'inspect':
      yieldDebuggerToDevtools(sender)
      if (!sender.isDevToolsOpened()) sender.openDevTools({ mode: 'detach' })
      sender.inspectElement(ctx.x, ctx.y)
      return
    case 'translate:selection:fast':
      translate(sender, ctx, 'selection', 'fast')
      return
    case 'translate:selection:ai':
      translate(sender, ctx, 'selection', 'ai')
      return
    case 'translate:page:fast':
      translate(sender, ctx, 'page', 'fast')
      return
    case 'translate:page:ai':
      translate(sender, ctx, 'page', 'ai')
      return
    case 'translate:toggle':
      mainWindow()?.webContents.send('web:translate', { wcId: sender.id, mode: 'toggle' } satisfies WebTranslatePayload)
      return
    case 'translate:clear':
      mainWindow()?.webContents.send('web:translate', { wcId: sender.id, mode: 'clear' } satisfies WebTranslatePayload)
      return

    case 'makeNode':
      // Landing the card is the render layer's job (only it knows which tab this guest is and which goal it belongs to)
      mainWindow()?.webContents.send('web:page-make-node', sender.id)
      return
  }
}

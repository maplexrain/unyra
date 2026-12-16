/**
 * Shortcut key module: register, rebind, reset, conflict detection.
 *
 * Parsing and display of the combo itself live in lib/keyCombo (pure functions, no React dependency);
 * this layer manages 'who registered which combo, and whom to wake on press'. Three design choices:
 *
 * 1. **Only one global listener.** The module itself attaches a pair of keydown / keyup on document;
 *    features register callbacks via subscribeShortcut — rather than each feature adding its own
 *    addEventListener. This way 'who occupies this combo' has one place to state it, making conflict
 *    detection meaningful; the listener is lazily attached: none when there are no subscriptions.
 *
 * 2. **Combos are stored as strings** (`Ctrl+Shift+K`), not objects. setting.yaml is for humans;
 *    the string is the most direct; parsing / formatting are all kept in lib/keyCombo, outsiders see only
 *    the string.
 *
 * 3. **Hold-down and press-and-release share one set.** Callbacks split into down / up two; press-type
 *    uses down only (up optional). Auto-repeat (continuous keydown when a key is held) is ignored
 *    throughout, otherwise hold-type features would restart constantly.
 *
 * One more rule lives in shouldFire: **with focus in an input, combos without modifier keys do not
 * fire**. Otherwise after binding a feature to 'K', that letter cannot be typed in the chat box.
 */

import { t } from '../i18n'
import { readUserSettings, writeUserSettings } from './userSettings'
import {
  canonicalCombo,
  comboFromEvent,
  comboLabel,
  formatCombo,
  normalizeKeyName,
  parseCombo,
  type KeyCombo,
} from './keyCombo'

/*
 * The combo pure functions are forwarded from here: callers (settings panel) recognize only the
 * lib/shortcuts door, and need not know they actually live in keyCombo.
 */
export {
  canonicalCombo,
  comboFromEvent,
  comboLabel,
  formatCombo,
  keyLabel,
  normalizeKeyName,
  parseCombo,
} from './keyCombo'
export type { KeyCombo } from './keyCombo'

export interface ShortcutDef {
  id: string
  /** Name shown in the settings panel */
  label: string
  /** One-line description of what it does */
  hint: string
  /** Default combo (canonical spelling, see formatCombo) */
  def: string
}

/**
 * Every registerable shortcut. **Add a feature here**, both settings panel and runtime read it.
 * id is the storage key; do not change it once published (changing it drops the user's rebinds).
 */
export const SHORTCUT_DEFS: ShortcutDef[] = [

  {
    id: 'learn.save',
    label: '保存文档',
    hint: '把当前这份文档保存下来：源码视图里的改动先进暂存区，这一下才写进文档（本地文件写回原文件）',
    def: 'Ctrl+S',
  },
  {
    id: 'doc.find',
    label: '文档内查找',
    hint: '在文档区打开查找条，命中处会被标出来（预览与源码都支持）',
    def: 'Ctrl+F',
  },
  {
    id: 'doc.replace',
    label: '文档内替换',
    hint: '打开查找条并展开替换行；替换只在源码视图里可用（预览是只读的）',
    def: 'Ctrl+H',
  },
  {
    id: 'doc.export',
    label: '导出文档',
    hint: '把当前这份文档导出成 Markdown 源文件、HTML 网页或 PDF',
    def: 'Ctrl+E',
  },
  {
    id: 'learn.closeTab',
    label: '关闭当前标签页',
    hint: '关掉焦点那一格里正看着的页签；有没保存的改动时照旧先问一声（同页签上那颗 ×）',
    def: 'Ctrl+W',
  },
  {
    id: 'learn.back',
    label: '返回上一浏览页面',
    hint: '按实际浏览顺序回到刚才看过的页签；连续按可一直往前退，不改变页签的排列',
    def: 'Ctrl+B',
  },
  {
    id: 'view.explorer',
    label: '资源管理器',
    hint: '开 / 关左侧全局浮动资源管理器；顶栏那三条杠按钮是同一个动作',
    def: 'Alt+R',
  },
  {
    id: 'tools.screenshot',
    label: '屏幕截图',
    hint: '快速唤出截图工具进行区域截屏、取色与批注',
    def: 'F1',
  },
  {
    id: 'learn.structPopout',
    label: '弹出节点宇宙',
    hint: '把当前目标的节点宇宙弹到文档区上方（浮层，不切页签）；按键或双击 Ctrl 唤出，Esc 收回',
    def: 'F2',
  },
  {
    id: 'web.newTab',
    label: '新建网页页签',
    hint: '在焦点格里开一个网页页签（内置浏览器）；焦点已经在网页页签上时，把光标挪到它的地址栏',
    def: 'Ctrl+L',
  },
  {
    id: 'source.foldCurrent',
    label: '折叠当前代码块',
    hint: '折叠当前光标所在或包裹的最内层代码块',
    def: 'Ctrl+-',
  },
  {
    id: 'source.unfoldCurrent',
    label: '展开当前代码块',
    hint: '展开当前光标所在或覆盖的代码块',
    def: 'Ctrl+=',
  },
]

/**
 * Occupied combos: ones the system or app already uses, cannot be bound.
 * Without blocking this, the user would bind away copy and then think the program is broken.
 */
const RESERVED: Array<{ combo: string; why: string }> = [
  { combo: 'Ctrl+C', why: '复制' },
  { combo: 'Ctrl+V', why: '粘贴' },
  { combo: 'Ctrl+X', why: '剪切' },
  { combo: 'Ctrl+A', why: '全选' },
  { combo: 'Ctrl+Z', why: '撤销' },
  { combo: 'Ctrl+Y', why: '重做' },
  { combo: 'Ctrl+F', why: '查找' },
  { combo: 'Ctrl+H', why: '替换' },
  { combo: 'Ctrl+E', why: '导出文档' },
  { combo: 'Ctrl+P', why: '打印' },
  { combo: 'Ctrl+R', why: '重新加载窗口' },
  { combo: 'Ctrl+Shift+R', why: '重新加载窗口' },
  { combo: 'Ctrl+Shift+I', why: '开发者工具' },
  { combo: 'F12', why: '开发者工具' },
  { combo: 'Alt+F4', why: '关闭窗口' },
  { combo: 'Escape', why: '关闭当前弹窗' },
]

/* ---------- State (memory + setting.yaml) ---------- */

/** id → combo string; def when omitted. Normalized once on load; bad values dropped outright */
let bindings: Record<string, string> = {}

function normalizeBindings(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!raw || typeof raw !== 'object') return out
  const known = new Set(SHORTCUT_DEFS.map((d) => d.id))
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!known.has(id) || typeof value !== 'string') continue
    const combo = canonicalCombo(value)
    if (combo) out[id] = combo
  }
  return out
}

/**
 * The screenshot hotkey has an extra system-level implementation: screenHelper's low-level keyboard
 * hook works outside page focus. After rebind / startup load the new combo must be synced over,
 * otherwise the old F1 still summons screenshots in any app. The Node probe has no window/native
 * bridge; silently skipped here.
 */
function syncGlobalScreenshotShortcut(): void {
  if (typeof window === 'undefined') return
  const win = window as unknown as {
    unyraNative?: { tools?: { setScreenshotShortcut?: (combo: string) => Promise<{ ok: boolean; error?: string }> } }
    mojiNative?: { tools?: { setScreenshotShortcut?: (combo: string) => Promise<{ ok: boolean; error?: string }> } }
  }
  const tools = (win.unyraNative ?? win.mojiNative)?.tools
  if (!tools?.setScreenshotShortcut) return
  try {
    void tools.setScreenshotShortcut(bindingOf('tools.screenshot')).catch(() => {})
  } catch {
    // When the bridge is unavailable, screenshots still work via the in-page shortcut; the main flow is unaffected
  }
}

const bindingListeners = new Set<() => void>()

/** Notify the display layer (e.g. the shortcut badge in the tool menu) to refresh after rebind / reset / user switch */
export function subscribeShortcutBindings(listener: () => void): () => void {
  bindingListeners.add(listener)
  return () => bindingListeners.delete(listener)
}

function notifyBindingsChanged(): void {
  for (const listener of bindingListeners) {
    try {
      listener()
    } catch {
      // A display-layer subscription failure does not affect the shortcut itself
    }
  }
}

/** Called on startup / user switch (see lib/boot); back to all defaults when logged out */
export function refreshShortcuts(): void {
  bindings = normalizeBindings(readUserSettings('shortcuts'))
  notifyBindingsChanged()
  syncGlobalScreenshotShortcut()
}

/** Current combo string: default when not changed */
export function bindingOf(id: string): string {
  const def = SHORTCUT_DEFS.find((d) => d.id === id)
  if (!def) return ''
  return bindings[id] ?? def.def
}

function commit(): void {
  writeUserSettings('shortcuts', bindings)
  notifyBindingsChanged()
  syncGlobalScreenshotShortcut()
}

/** The other entry occupying the same combo (returns id and name) */
function conflictWith(id: string, combo: string): { id: string; label: string } | null {
  for (const def of SHORTCUT_DEFS) {
    if (def.id === id) continue
    if (bindingOf(def.id) === combo) return { id: def.id, label: def.label }
  }
  return null
}

function reservedWith(combo: string): string | null {
  const hit = RESERVED.find((r) => r.combo === combo)
  return hit ? hit.why : null
}

export interface ShortcutRow extends ShortcutDef {
  combo: string
  /** Whether changed (settings panel shows 'reset' based on this) */
  custom: boolean
  /** Whom it collided with (normally empty — blocked at set time; this catches a hand-edited broken settings file) */
  conflict: string | null
}

export function shortcutRows(): ShortcutRow[] {
  return SHORTCUT_DEFS.map((def) => {
    const combo = bindingOf(def.id)
    const other = conflictWith(def.id, combo)
    return { ...def, combo, custom: combo !== def.def, conflict: other ? other.label : null }
  })
}

export type SetShortcutResult = { ok: true } | { ok: false; error: string }

/** Rebind. Conflicts and occupied combos are rejected on the spot — let the user pick another, rather than saving first and sorting later */
export function setShortcut(id: string, raw: string): SetShortcutResult {
  const def = SHORTCUT_DEFS.find((d) => d.id === id)
  if (!def) return { ok: false, error: t('没有这个快捷键') }
  const combo = canonicalCombo(raw)
  if (!combo) return { ok: false, error: t('至少要有一个主键，例如 Ctrl+K') }
  const parsed = parseCombo(combo) as KeyCombo
  const hasMod = parsed.ctrl || parsed.alt || parsed.meta
  const fkey = /^F\d{1,2}$/.test(parsed.key)
  if (!hasMod && !fkey) {
    return { ok: false, error: t('请带上 Ctrl / Alt / Win，或改用 F1~F12——单独一个字母会和打字冲突') }
  }
  /*
   * An occupied combo cannot be bound — **unless it is its own default**:
   * 'Find in document' defaults to Ctrl+F, and Ctrl+F is also in the occupied table (the table blocks
   * 'others grabbing it'). Without this one line, after the user rebinds away and tries to come back
   * they are blocked by themselves, with a message still saying 'Ctrl+F is for find'.
   * The error is assembled here (the display side receives the finished product); occupation reason
   * and conflict name each go through t() as well.
   */
  const why = reservedWith(combo)
  if (why && def.def !== combo)
    return { ok: false, error: t('{0} 是「{1}」用的，换一个', comboLabel(combo), t(why)) }
  const other = conflictWith(id, combo)
  if (other) return { ok: false, error: t('和「{0}」撞了，换一个', t(other.label)) }
  bindings = { ...bindings, [id]: combo }
  commit()
  return { ok: true }
}

/** Reset one entry */
export function resetShortcut(id: string): void {
  const def = SHORTCUT_DEFS.find((d) => d.id === id)
  if (!def || !(id in bindings)) return
  const next = { ...bindings }
  delete next[id]
  bindings = next
  commit()
}

/** Reset all */
export function resetAllShortcuts(): void {
  bindings = {}
  commit()
}

/* ---------- Runtime ---------- */

export interface ShortcutHandlers {
  /** Press. Auto-repeat does not call repeatedly. */
  down?: (e: KeyboardEvent) => void
  /** Release (hold-type; press-type may omit) */
  up?: (e: KeyboardEvent) => void
  /**
   * Whether this event should be claimed by this shortcut. On false: no preventDefault, no held state
   * registered, and the key falls through to the lower layer as usual (e.g. the source editor's Vim
   * Ctrl+B page turn).
   */
  when?: (e: KeyboardEvent) => boolean
}

const handlers = new Map<string, ShortcutHandlers>()
/** Currently held: id → the combo at that time. On keyup it decides whom to finish */
const active = new Map<string, KeyCombo>()
let listening = false

/**
 * Programmatically trigger a registered shortcut action (for Vim colon-command mode or external call)
 */
export function triggerShortcutAction(id: string): boolean {
  const h = handlers.get(id)
  if (h?.down) {
    try {
      const evt = typeof KeyboardEvent !== 'undefined' ? new KeyboardEvent('keydown') : ({} as any)
      h.down(evt)
      return true
    } catch {
      return false
    }
  }
  return false
}

/** Is focus in a typeable place (input, textarea, editable region) */
function typingTarget(): boolean {
  const el = document.activeElement as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}

/**
 * Whether this event should fire.
 * The only exception is written above: while typing, combos without Ctrl/Alt/Win are all passed through
 * (the key enters the input as usual).
 *
 * **F1~F12 are the second exception**: function keys do not land characters in the input, and what they
 * bind is mostly 'a whole-interface matter' (developer tools and similar). Pressing F11 while the
 * cursor happens to be in the source editor or chat input would do nothing, and the user would just
 * think the shortcut is broken. This is the same rule as setShortcut allowing a standalone F-key
 * binding (see the 'or use F1~F12' line there).
 */
function shouldFire(combo: KeyCombo): boolean {
  if (!typingTarget()) return true
  if (combo.ctrl || combo.alt || combo.meta) return true
  return /^F\d{1,2}$/.test(combo.key)
}

/**
 * On macOS treat Ctrl in the binding as Cmd: the Windows habit is Ctrl+S, on Mac the pressed key is
 * Cmd+S, and both should respond. Only the main modifier is swapped; Shift/Alt untouched (Cmd+Shift+I
 * and Ctrl+Shift+I are different things).
 */
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent)

function idsFor(combo: KeyCombo): string[] {
  const wanted = new Set([formatCombo(combo)])
  if (IS_MAC) wanted.add(formatCombo({ ...combo, ctrl: combo.meta, meta: combo.ctrl }))
  return SHORTCUT_DEFS.filter((d) => handlers.has(d.id) && wanted.has(bindingOf(d.id))).map((d) => d.id)
}

function releaseAll(e?: KeyboardEvent): void {
  for (const [id, combo] of [...active]) {
    active.delete(id)
    const h = handlers.get(id)
    if (h?.up) h.up(e ?? new KeyboardEvent('keyup', { key: combo.key }))
  }
}

/** The settings panel's 'press a new combo' is recording keys: during this time nothing fires and no event is blocked */
let recording = false

export function setShortcutRecording(on: boolean): void {
  recording = on
}

function onKeyDown(e: KeyboardEvent): void {
  if (recording) return
  const combo = comboFromEvent(e)
  if (!combo || !shouldFire(combo)) return
  const ids = idsFor(combo).filter((id) => handlers.get(id)?.when?.(e) !== false)
  if (ids.length) {
    // Claim this event: without preventDefault, Ctrl+S and the like get done away with by the browser / shell
    e.preventDefault()
    e.stopPropagation()
    for (const id of ids) {
      if (active.has(id)) continue
      active.set(id, combo)
      handlers.get(id)?.down?.(e)
    }
  }
}

function onKeyUp(e: KeyboardEvent): void {
  if (!active.size) return
  const released = normalizeKeyName(e.key)
  const modsUp = !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey
  for (const [id, combo] of [...active]) {
    // Main key released, or a modifier released first (all four released) — either counts as this 'hold' ending
    if (released === combo.key || (modsUp && released === null)) {
      active.delete(id)
      handlers.get(id)?.up?.(e)
    }
  }
}

function onBlur(): void {
  // keyup is missed when switching away from the window: without closing out, 'hold to talk' would keep recording
  releaseAll()
}

/**
 * Fire once directly by combo (**no DOM event**).
 *
 * Why this hole is needed: when focus is inside the built-in browser's <webview>, key presses never
 * reach the host document — the key is eaten by the guest process and the host does not even receive
 * keydown. After the main process relays the combo back, if it still synthesizes a KeyboardEvent on
 * the host document and expects it to bubble all the way to the window capture listener, any link
 * failure (synthesized event target, bubble path, another listener's stopPropagation) fails silently,
 * and such failure has no error to see. So relayed keys go through here: look up the registry by combo
 * and call directly, removing a whole layer of 'can the event get through' uncertainty.
 *
 * Semantics match onKeyDown: does not fire while recording a rebind; with focus in an input only
 * combos carrying a modifier (or F keys) count; the same id does not re-fire before keyup (no hold
 * repeat). Returns 'whether claimed by the host', for logs and callers to judge.
 */
export function fireShortcut(combo: KeyCombo, e?: KeyboardEvent): boolean {
  if (recording) return false
  if (!shouldFire(combo)) return false
  const ids = idsFor(combo).filter((id) => {
    const h = handlers.get(id)
    return !h?.when || !e || h.when(e)
  })
  if (!ids.length) return false
  for (const id of ids) {
    if (active.has(id)) continue
    active.set(id, combo)
    handlers.get(id)?.down?.(e as KeyboardEvent)
  }
  return true
}

/** Release paired with fireShortcut: close out this pressed id (hold-type features' up callback here) */
export function releaseShortcut(combo: KeyCombo, e?: KeyboardEvent): void {
  const ids = idsFor(combo)
  if (!ids.length) return
  for (const id of ids) {
    if (!active.has(id)) continue
    active.delete(id)
    handlers.get(id)?.up?.(e as KeyboardEvent)
  }
}

/**
 * Close out every 'held' combo at once.
 *
 * For cases where 'the release event will never come': when a web page tab is closed / the page
 * navigates away, the held keys inside can never send keyup again, and the host side's combo stays in
 * held state — a state used for **dedup** — so that shortcut stops responding and no error appears.
 */
export function releaseAllShortcuts(): void {
  releaseAll()
}

function ensureListening(): void {
  if (listening || typeof window === 'undefined') return
  listening = true
  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('keyup', onKeyUp, true)
  window.addEventListener('blur', onBlur)
}

function maybeStopListening(): void {
  if (!listening || handlers.size) return
  listening = false
  window.removeEventListener('keydown', onKeyDown, true)
  window.removeEventListener('keyup', onKeyUp, true)
  window.removeEventListener('blur', onBlur)
}

/** Register a shortcut; returns the unregister function. The same id may register multiple copies (all receive) */
export function subscribeShortcut(id: string, h: ShortcutHandlers): () => void {
  handlers.set(id, h)
  ensureListening()
  // The registration surface changed, so the relay set changes with it (see components/learn/workspace/guestKeyBridge)
  notifyBindingsChanged()
  return () => {
    handlers.delete(id)
    active.delete(id)
    maybeStopListening()
    notifyBindingsChanged()
  }
}

/**
 * Combos **worth relaying** when focus is in a web page tab (canonical strings).
 *
 * Count only bindings that are 'actually registered': relaying a combo with no listener attached goes
 * nowhere, and only blocks the web page's keys for nothing. The main process compares this table
 * against `before-input-event` (relayed over web:forward-keys), so it must stay in sync with rebinds
 * — `subscribeShortcutBindings` notifies on rebind and registration-surface changes, see guestKeyBridge.
 */
export function forwardableCombos(): string[] {
  const out = new Set<string>()
  for (const def of SHORTCUT_DEFS) {
    if (!handlers.has(def.id)) continue
    const combo = canonicalCombo(bindingOf(def.id))
    if (combo) out.add(combo)
  }
  return [...out]
}

/*
 * There is no useShortcut here: that React wrapper lives in lib/useShortcut.
 * The split keeps this file 'React-free' — the Node probe (scripts/agent-ops.test.ts) imports the
 * registry and pure functions; dragging React in makes it unable to run.
 */

/** For tests: clear runtime state (the settings panel's 'reset all' goes through resetAllShortcuts) */
export function __resetRuntime(): void {
  releaseAll()
  handlers.clear()
  maybeStopListening()
  notifyBindingsChanged()
}
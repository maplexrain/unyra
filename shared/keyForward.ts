/**
 * Key-channel format between host and web page tab (shared by the main process and the renderer).
 *
 * Why a channel at all: while focus is inside the <webview>, the guest process eats the key first
 * and the host window's keydown never fires — so sidebar, command palette, save and close-tab
 * shortcuts are all dead inside a page tab. The main process's `before-input-event` is the only
 * place that sees the key early enough.
 *
 * Two things must use one notation, or 'combos the main process knows' and 'bindings the host
 * registered' will not line up:
 * - the canonical combo string (exactly like formatCombo in src/lib/keyCombo: Ctrl / Alt / Shift /
 *   Win / main key);
 * - canonical main-key names (exactly like normalizeKeyName in src/lib/keyCombo).
 * Only those two small pure functions are duplicated here (the main process does not import src/,
 * so changes there must be mirrored).
 */

/** One key forwarded to the host (the renderer synthesizes a KeyboardEvent from it) */
export interface GuestKeyPayload {
  type: 'keydown' | 'keyup'
  key: string
  ctrl: boolean
  alt: boolean
  shift: boolean
  meta: boolean
}

/** Same table as KEY_ALIAS in src/lib/keyCombo.ts */
const KEY_ALIAS: Record<string, string> = {
  ' ': 'Space',
  spacebar: 'Space',
  esc: 'Escape',
  escape: 'Escape',
  return: 'Enter',
  enter: 'Enter',
  del: 'Delete',
  delete: 'Delete',
  backspace: 'Backspace',
  tab: 'Tab',
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
}

/** e.key / Electron input.key → canonical main-key name; modifier-only keys return null */
export function canonicalKeyOf(raw: string): string | null {
  if (!raw) return null
  const lower = raw.toLowerCase()
  const alias = KEY_ALIAS[lower]
  if (alias) return alias
  if (lower === 'control' || lower === 'shift' || lower === 'alt' || lower === 'meta') return null
  if (raw.length === 1) return raw.toUpperCase()
  if (/^f\d{1,2}$/i.test(raw)) return raw.toUpperCase()
  return raw
}

/** One physical key press → canonical combo string (`Ctrl+Shift+K`); modifier-only presses return null */
export function canonicalComboOf(input: {
  key: string
  control?: boolean
  alt?: boolean
  shift?: boolean
  meta?: boolean
}): string | null {
  const key = canonicalKeyOf(input.key)
  if (!key) return null
  const parts: string[] = []
  if (input.control) parts.push('Ctrl')
  if (input.alt) parts.push('Alt')
  if (input.shift) parts.push('Shift')
  if (input.meta) parts.push('Win')
  parts.push(key)
  return parts.join('+')
}

/** Physical key → channel payload (canonical key name, so the synthesized KeyboardEvent matches) */
export function guestKeyPayloadOf(
  input: { key: string; control?: boolean; alt?: boolean; shift?: boolean; meta?: boolean },
  type: GuestKeyPayload['type'],
): GuestKeyPayload | null {
  const key = canonicalKeyOf(input.key)
  if (!key) return null
  return {
    type,
    key,
    ctrl: !!input.control,
    alt: !!input.alt,
    shift: !!input.shift,
    meta: !!input.meta,
  }
}

/** Combo strings pushed down by the host → a clean set (drop empties, dedupe, cap length, discard bad values) */
export function normalizeForwardList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const text = item.trim()
    if (!text || text.length > 40) continue
    out.add(text)
    if (out.size >= 64) break
  }
  return [...out]
}

/**
 * Fallback for when the host has **not yet** pushed a forward set: equals the default bindings of
 * SHORTCUT_DEFS in src/lib/shortcuts.ts.
 *
 * Why a fallback: the forward set is pushed up by the renderer (web:forward-keys) once the
 * workspace mounts and after any change in the set of registrable surfaces. If any link in that
 * uplink did not run (older build, workspace not mounted yet, or the push itself failed), the main
 * process holds an empty table — and then no shortcut works inside a page tab. The symptom looks
 * exactly like 'key events are not reaching the host', with no hint at all.
 *
 * The fallback applies **only when the table is empty**: once the host pushes (even an empty
 * array, which means it really computed one), the host wins. Consistency between this table and
 * shortcuts.ts is checked by tests/keyForwardDefaults.test.ts; the two must not drift.
 */
export const BUILTIN_FORWARD_COMBOS: readonly string[] = [
  'Ctrl+S', // learn.save — save
  'Ctrl+F', // doc.find — find
  'Ctrl+H', // doc.replace — replace
  'Ctrl+E', // doc.export — export
  'Ctrl+W', // learn.closeTab — close tab
  'Ctrl+B', // learn.back — go back one page
  'Alt+R', // view.explorer — resource explorer
  'F1', // tools.screenshot — screenshot
  'F2', // learn.structPopout — topology popout
  'Ctrl+L', // web.newTab — new page tab
  'Ctrl+-', // source.foldCurrent — fold
  'Ctrl+=', // source.unfoldCurrent — unfold
]

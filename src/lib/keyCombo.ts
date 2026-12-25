/**
 * String representation of key combos: parse, normalize, display.
 *
 * A standalone file, depending on neither React nor any state, for two reasons:
 *
 * 1. It's pure functions worth testing on their own (the shortcutTests in
 *    `scripts/agent-ops.test.ts` import only this file, so React needn't be dragged into
 *    the Node probe);
 * 2. 'What a combo looks like' is needed in three places: storage (that string in
 *    setting.yaml), keyboard events (translate to a combo), and the UI (display as
 *    Ctrl + K). One place keeps them from drifting apart.
 *
 * The storage format is canonical: modifiers in fixed Ctrl / Alt / Shift / Win order, the
 * primary key in its canonical name. `ctrl+shift+k`, `Shift+Ctrl+K`, and `⌘K` all parse
 * in; only one form is written out.
 */
import { t } from '../i18n'

/** One combo: four modifier slots + one primary key (primary key already normalized, see normalizeKeyName) */
export interface KeyCombo {
  ctrl: boolean
  alt: boolean
  shift: boolean
  meta: boolean
  key: string
}

/** Canonical name of the primary key: e.key from events and user-written literals both converge here */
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

/** Short display name (read by the settings panel and hints) */
const KEY_LABEL: Record<string, string> = {
  Space: 'Space',
  Escape: 'Esc',
  Enter: 'Enter',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Del',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
}

const MOD_ALIAS: Record<string, 'ctrl' | 'alt' | 'shift' | 'meta'> = {
  ctrl: 'ctrl',
  control: 'ctrl',
  '⌃': 'ctrl',
  alt: 'alt',
  option: 'alt',
  '⌥': 'alt',
  shift: 'shift',
  '⇧': 'shift',
  meta: 'meta',
  cmd: 'meta',
  command: 'meta',
  win: 'meta',
  super: 'meta',
  '⌘': 'meta',
}

/** e.key → canonical primary-key name; null when unrecognized (bare modifiers, Dead keys) */
export function normalizeKeyName(raw: string): string | null {
  if (!raw) return null
  const lower = raw.toLowerCase()
  const alias = KEY_ALIAS[lower]
  if (alias) return alias
  if (lower === 'control' || lower === 'shift' || lower === 'alt' || lower === 'meta') return null
  if (raw.length === 1) return raw.toUpperCase()
  if (/^f\d{1,2}$/i.test(raw)) return raw.toUpperCase()
  return raw
}

/** Display name of the primary key: letters uppercase, arrow keys as arrows, space as 'Space' (key names go through t() here; keys are already registered in the shell slice) */
export function keyLabel(key: string): string {
  const label = KEY_LABEL[key]
  return label ? t(label) : key.length === 1 ? key.toUpperCase() : key
}

/** Normalize to the storage string (modifier order fixed: Ctrl / Alt / Shift / Win) */
export function formatCombo(combo: KeyCombo): string {
  const parts: string[] = []
  if (combo.ctrl) parts.push('Ctrl')
  if (combo.alt) parts.push('Alt')
  if (combo.shift) parts.push('Shift')
  if (combo.meta) parts.push('Win')
  parts.push(combo.key)
  return parts.join('+')
}

/** Render human-readable: spaces between modifiers for readability */
export function comboLabel(text: string): string {
  const combo = parseCombo(text)
  if (!combo) return text
  const parts: string[] = []
  if (combo.ctrl) parts.push('Ctrl')
  if (combo.alt) parts.push('Alt')
  if (combo.shift) parts.push('Shift')
  if (combo.meta) parts.push('Win')
  parts.push(keyLabel(combo.key))
  return parts.join(' + ')
}

/** Parse a storage string; null when unrecognized (a hand-edited settings file shouldn't crash it) */
export function parseCombo(text: string): KeyCombo | null {
  if (typeof text !== 'string' || !text.trim()) return null
  const tokens = text.split('+').map((part) => part.trim()).filter(Boolean)
  if (!tokens.length) return null
  const combo: KeyCombo = { ctrl: false, alt: false, shift: false, meta: false, key: '' }
  for (const token of tokens) {
    const mod = MOD_ALIAS[token.toLowerCase()]
    if (mod) {
      combo[mod] = true
      continue
    }
    if (combo.key) return null
    const key = normalizeKeyName(token)
    if (!key) return null
    combo.key = key
  }
  return combo.key ? combo : null
}

/** Tidy a normalized string: parse once then format; anything written to the settings file is canonical */
export function canonicalCombo(text: string): string | null {
  const combo = parseCombo(text)
  return combo ? formatCombo(combo) : null
}

/** One keyboard event → combo; null when only modifiers were pressed (that's not a combo, it's a half) */
export function comboFromEvent(e: KeyboardEvent): KeyCombo | null {
  const key = normalizeKeyName(e.key)
  if (!key) return null
  return { ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey, key }
}
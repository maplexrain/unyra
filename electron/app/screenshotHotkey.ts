/**
 * Cross-process description of the screenshot global hotkey: the renderer only normalizes the combo
 * string (`Ctrl+Shift+S` / `F1`); the main process translates it into a Windows virtual key code +
 * modifier bits and hands it to screenHelper's low-level keyboard hook. Kept as a pure function so
 * the main process and native helper do not each re-interpret the combo syntax.
 */

export const HOTKEY_MOD_CTRL = 1
export const HOTKEY_MOD_SHIFT = 2
export const HOTKEY_MOD_ALT = 4
export const HOTKEY_MOD_WIN = 8

export interface ScreenshotHotkey {
  /** Windows virtual key code (VK_*) */
  vk: number
  /** Modifier bitmask: 1 Ctrl / 2 Shift / 4 Alt / 8 Win */
  mods: number
}

const VK: Record<string, number> = {
  Space: 0x20,
  Escape: 0x1b,
  Enter: 0x0d,
  Tab: 0x09,
  Backspace: 0x08,
  Delete: 0x2e,
  Insert: 0x2d,
  Home: 0x24,
  End: 0x23,
  PageUp: 0x21,
  PageDown: 0x22,
  ArrowUp: 0x26,
  ArrowDown: 0x28,
  ArrowLeft: 0x25,
  ArrowRight: 0x27,
  CapsLock: 0x14,
  NumLock: 0x90,
  ScrollLock: 0x91,
  PrintScreen: 0x2c,
}

/** These characters need Shift to be typed from the same VK position */
const SYMBOL_VK: Record<string, { vk: number; shift: boolean }> = {
  '-': { vk: 0xbd, shift: false },
  _: { vk: 0xbd, shift: true },
  '=': { vk: 0xbb, shift: false },
  '+': { vk: 0xbb, shift: true },
  '[': { vk: 0xdb, shift: false },
  '{': { vk: 0xdb, shift: true },
  ']': { vk: 0xdd, shift: false },
  '}': { vk: 0xdd, shift: true },
  ';': { vk: 0xba, shift: false },
  ':': { vk: 0xba, shift: true },
  "'": { vk: 0xde, shift: false },
  '"': { vk: 0xde, shift: true },
  ',': { vk: 0xbc, shift: false },
  '<': { vk: 0xbc, shift: true },
  '.': { vk: 0xbe, shift: false },
  '>': { vk: 0xbe, shift: true },
  '/': { vk: 0xbf, shift: false },
  '?': { vk: 0xbf, shift: true },
  '\\': { vk: 0xdc, shift: false },
  '|': { vk: 0xdc, shift: true },
  '`': { vk: 0xc0, shift: false },
  '~': { vk: 0xc0, shift: true },
  '!': { vk: 0x31, shift: true },
  '@': { vk: 0x32, shift: true },
  '#': { vk: 0x33, shift: true },
  $: { vk: 0x34, shift: true },
  '%': { vk: 0x35, shift: true },
  '^': { vk: 0x36, shift: true },
  '&': { vk: 0x37, shift: true },
  '*': { vk: 0x38, shift: true },
  '(': { vk: 0x39, shift: true },
  ')': { vk: 0x30, shift: true },
}

function keyVk(key: string): { vk: number; shift: boolean } | null {
  if (/^[A-Z]$/.test(key)) return { vk: key.charCodeAt(0), shift: false }
  if (/^[0-9]$/.test(key)) return { vk: key.charCodeAt(0), shift: false }
  const f = /^F([1-9]|1[0-9]|2[0-4])$/.exec(key)
  if (f) return { vk: 0x70 + Number(f[1]) - 1, shift: false }
  const named = VK[key]
  if (named) return { vk: named, shift: false }
  return SYMBOL_VK[key] ?? null
}

/**
 * Parse the normalized combo string. Return null on parse failure — the main process rejects this
 * dispatch and keeps the previously active hotkey, instead of silently falling back to F1.
 */
export function parseScreenshotHotkey(combo: string): ScreenshotHotkey | null {
  if (typeof combo !== 'string' || !combo.trim()) return null
  const raw = combo.trim()
  // When the main key itself is `+`, formatCombo writes `Ctrl++`; peel it off the end first,
  // then split modifiers on the plain `+`, avoiding an empty token that would be misread.
  const literalPlus = raw.endsWith('++')
  const head = literalPlus ? raw.slice(0, -2) : raw
  const tokens = head.split('+').map((t) => t.trim()).filter(Boolean)
  if (literalPlus) tokens.push('+')
  if (!tokens.length) return null

  let mods = 0
  for (const token of tokens.slice(0, -1)) {
    const lower = token.toLowerCase()
    if (lower === 'ctrl' || lower === 'control') mods |= HOTKEY_MOD_CTRL
    else if (lower === 'shift') mods |= HOTKEY_MOD_SHIFT
    else if (lower === 'alt' || lower === 'option') mods |= HOTKEY_MOD_ALT
    else if (lower === 'win' || lower === 'meta' || lower === 'cmd' || lower === 'command' || lower === 'super')
      mods |= HOTKEY_MOD_WIN
    else return null
  }

  const key = keyVk(tokens[tokens.length - 1])
  if (!key) return null
  return { vk: key.vk, mods: mods | (key.shift ? HOTKEY_MOD_SHIFT : 0) }
}

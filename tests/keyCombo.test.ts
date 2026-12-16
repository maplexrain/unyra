/**
 * Unit cases for keyCombo (the vitest template: new cases follow this one).
 *
 * Pinned here is the "string ↔ combo key" layer: what the user presses, what is stored in
 * setting.yaml, what the settings panel shows. If this layer is wrong the UI does not
 * report an error — pressing Ctrl+T does nothing, or after changing the key and reading
 * it back it has become another key; the user only sees "the software is broken", so the
 * round-trip and canonical form are written here.
 *
 * Cases live in tests/ rather next to src/lib: tsconfig.app.json's include is ["src"] and
 * the vite build scans that side, so mixing cases in would bundle them into the product
 * (see docs/development.md "Tests" section).
 */
import { describe, expect, it } from 'vitest'

import {
  canonicalCombo,
  comboFromEvent,
  comboLabel,
  formatCombo,
  keyLabel,
  normalizeKeyName,
  parseCombo,
} from '../src/lib/keyCombo'

/**
 * comboFromEvent reads only the five fields on the event, so a plain object in Node
 * suffices — these cases therefore need no jsdom (and there is no real KeyboardEvent to
 * construct).
 */
function keyEvent(init: {
  key: string
  ctrlKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  metaKey?: boolean
}): KeyboardEvent {
  return { ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...init } as unknown as KeyboardEvent
}

/** Event → canonical string; fail directly if conversion is impossible (no non-null assertions scattered through the cases) */
function comboOf(e: KeyboardEvent): string {
  const combo = comboFromEvent(e)
  if (!combo) throw new Error('这个事件里没有组合键：' + e.key)
  return formatCombo(combo)
}

describe('组合串的规范形', () => {
  it('大小写与修饰键顺序都收敛成一种写法', () => {
    // Whatever the user types, only one form lands in setting.yaml: Ctrl / Alt / Shift / Win in order
    expect(canonicalCombo('ctrl+shift+k')).toBe('Ctrl+Shift+K')
    expect(canonicalCombo('Shift+Ctrl+K')).toBe('Ctrl+Shift+K')
  })

  it('mac 的符号修饰键也认，但存下来仍是 Win 那一套', () => {
    // Folding ⌘ into Win is deliberate: there is one storage format; platform differences stay at the UI and event layer
    expect(canonicalCombo('⌘+K')).toBe('Win+K')
    expect(canonicalCombo('⌃+⌥+⇧+⌘+K')).toBe('Ctrl+Alt+Shift+Win+K')
  })

  it('规范化是幂等的（设置文件被反复读写也不会越写越歪）', () => {
    for (const raw of ['ctrl+shift+k', '⌘+K', 'Alt+Enter', 'Ctrl+ ']) {
      const once = canonicalCombo(raw)
      expect(once === null ? null : canonicalCombo(once)).toBe(once)
    }
  })

  it('认不出来就回 null，不猜一个（设置文件被手改坏了也不该炸）', () => {
    expect(canonicalCombo('Ctrl+')).toBeNull() // Only modifiers, no main key
    expect(canonicalCombo('Ctrl+K+L')).toBeNull() // Two main keys
    expect(canonicalCombo('')).toBeNull()
  })
})

describe('主键与显示名', () => {
  it('e.key 与用户写的字面量都往同一组规范名上收', () => {
    expect(normalizeKeyName(' ')).toBe('Space') // The spacebar's e.key is a single space
    expect(normalizeKeyName('esc')).toBe('Escape')
    expect(normalizeKeyName('k')).toBe('K')
    expect(normalizeKeyName('F5')).toBe('F5')
  })

  it('纯修饰键不算主键（按住 Ctrl 不是一次组合键，是半截）', () => {
    expect(normalizeKeyName('Control')).toBeNull()
    expect(normalizeKeyName('Shift')).toBeNull()
    expect(comboFromEvent(keyEvent({ key: 'Control', ctrlKey: true }))).toBeNull()
  })

  it('给人看的那一份：符号键与空格换成看得懂的写法', () => {
    // What is stored is Space (an invisible space in the file nobody can read); what is shown is "空格"
    expect(formatCombo({ ctrl: true, alt: false, shift: false, meta: false, key: 'Space' })).toBe('Ctrl+Space')
    expect(comboLabel('Ctrl+Space')).toBe('Ctrl + 空格')
    expect(comboLabel('Ctrl+ArrowUp')).toBe('Ctrl + ↑')
    expect(keyLabel('Escape')).toBe('Esc')
  })
})

describe('键盘事件 → 组合键', () => {
  it('Ctrl+K：四个修饰位取事件上的，主键取规范名', () => {
    expect(comboOf(keyEvent({ key: 'k', ctrlKey: true }))).toBe('Ctrl+K')
  })

  it('按住 Shift 时 e.key 变大写，规范名仍是同一个键', () => {
    // The same physical key: e.key goes from 'k' to 'K' with Shift held; after normalization it must be the same binding
    expect(normalizeKeyName('k')).toBe(normalizeKeyName('K'))
    expect(comboOf(keyEvent({ key: 'K', ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+K')
  })

  it('空格键：e.key 是一个空格，照样认出来并落成 Ctrl+Space', () => {
    // If the write side misses this step, the user stores 'Ctrl+ ' — next parse returns null directly, and the binding silently vanishes
    expect(canonicalCombo(comboOf(keyEvent({ key: ' ', ctrlKey: true })))).toBe('Ctrl+Space')
  })

  it('mac 上按 Cmd+K：事件里是 metaKey，存下来是 Win+K', () => {
    // One setting.yaml shared by both platforms: what is written to the file is never "⌘" or "Cmd"
    expect(comboOf(keyEvent({ key: 'k', metaKey: true }))).toBe('Win+K')
    expect(parseCombo('Win+K')?.meta).toBe(true)
  })
})

describe('解析回来的组合', () => {
  it('四个修饰位与主键各就各位，没按的位是 false', () => {
    const combo = parseCombo('Alt+S')
    expect(combo?.alt).toBe(true)
    expect(combo?.key).toBe('S')
    expect(combo?.ctrl).toBe(false)
  })
})

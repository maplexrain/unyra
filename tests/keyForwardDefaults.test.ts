/**
 * The main process's "fallback forward list" must match the host's default binding table
 * (see BUILTIN_FORWARD_COMBOS in shared/keyForward and SHORTCUT_DEFS in src/lib/shortcuts).
 *
 * Why a dedicated test: these two tables live in the main process and the renderer
 * respectively, neither referencing the other — change a default key, or add a shortcut in
 * shortcuts and forget to sync the fallback table, and neither compilation nor typing
 * complains; only during the short window before the host pushes the forward list, one
 * shortcut quietly goes missing from web tabs.
 */
import { describe, expect, it } from 'vitest'
import { BUILTIN_FORWARD_COMBOS, canonicalComboOf, normalizeForwardList } from '../shared/keyForward'
import { SHORTCUT_DEFS } from '../src/lib/shortcuts'
import { canonicalCombo } from '../src/lib/keyCombo'

describe('兜底转发集', () => {
  it('逐条等于 SHORTCUT_DEFS 的默认绑定（规范形）', () => {
    const expected = SHORTCUT_DEFS.map((def) => canonicalCombo(def.def))
    expect(expected).not.toContain(null)
    expect([...BUILTIN_FORWARD_COMBOS]).toEqual(expected)
  })

  it('没有重复，且都能被主进程的组合格式化原样认出来', () => {
    expect(new Set(BUILTIN_FORWARD_COMBOS).size).toBe(BUILTIN_FORWARD_COMBOS.length)
    // A modifier-only combo is not a key press, so formatting necessarily returns null
    expect(canonicalComboOf({ key: 'Control' })).toBeNull()
    expect(canonicalComboOf({ key: 's', control: true })).toBe('Ctrl+S')
    expect(canonicalComboOf({ key: 'F2' })).toBe('F2')
    expect(canonicalComboOf({ key: '=', control: true })).toBe('Ctrl+=')
  })

  it('宿主推下来的数组要过一遍清洗：坏值、空串、超长一律丢', () => {
    expect(normalizeForwardList([' Ctrl+S ', '', 42, null, 'x'.repeat(41), 'Ctrl+S', 'F1'])).toEqual(['Ctrl+S', 'F1'])
    expect(normalizeForwardList('nope')).toEqual([])
  })
})

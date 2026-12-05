/**
 * 主进程的「兜底转发集」必须和宿主的默认绑定表一致（见 shared/keyForward 的
 * BUILTIN_FORWARD_COMBOS 与 src/lib/shortcuts 的 SHORTCUT_DEFS）。
 *
 * 为什么值得一条测试：这两张表分居主进程与渲染层，谁也不会引用谁——改了默认键位、
 * 或在 shortcuts 里加一条新快捷键而忘了同步兜底表，编译与类型都不会报错，
 * 只有在「宿主还没推转发集」的那一小段时间里，网页页签里的快捷键悄悄少一条。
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
    // 只带修饰键的写法不是一次按键，格式化必然给 null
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

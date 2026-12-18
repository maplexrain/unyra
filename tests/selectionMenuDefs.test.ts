/**
 * Guard test for the selection menu's single source of truth.
 *
 * The three renderers (doc page React / PDF page React / browser injected script) share
 * one definition; three things are pinned:
 * 1. Item order / hotkey / action name / icon path are this one set; any change must be
 *    synced through here;
 * 2. The menu has three items — understand / note / mark — on keys 1–3;
 * 3. The injected script really takes items and geometry from this definition, rather
 *    than copying it again.
 */
import { describe, expect, it } from 'vitest'
import {
  SELECTION_ITEMS,
  SELECTION_METRICS,
  builtinSelectionItems,
  selectionArrowFor,
} from '../shared/selectionMenuDefs'
import { buildSelectionWatcherScript } from '../shared/webSelectionMenu'

const LABELS = { understand: '了解', note: '注解', mark: '标记', markMarked: '取消标记' }

describe('划词菜单共享定义', () => {
  it('包含「了解 / 注解 / 标记」三项，热键 1–3，动作名互不相同', () => {
    expect(SELECTION_ITEMS.map((it) => it.key)).toEqual(['understand', 'note', 'mark'])
    expect(SELECTION_ITEMS.map((it) => it.hotkey)).toEqual([1, 2, 3])
    expect(new Set(SELECTION_ITEMS.map((it) => it.action)).size).toBe(3)
  })

  it('每项都有 18×18 里的 path 片段', () => {
    for (const it of SELECTION_ITEMS) {
      expect(it.paths).toMatch(/^<path /)
      expect(it.label.length).toBeGreaterThan(0)
    }
  })

  it('内置条目就是共享定义（不因调用参数增减）', () => {
    expect(builtinSelectionItems({ understand: false }).map((it) => it.key)).toEqual([
      'understand',
      'note',
      'mark',
    ])
    expect(builtinSelectionItems({ understand: true }).map((it) => it.key)).toEqual([
      'understand',
      'note',
      'mark',
    ])
    expect(builtinSelectionItems().find((it) => it.key === 'mark')?.hotkey).toBe(3)
  })

  it('注入脚本的条目与图标来自共享定义', () => {
    const script = buildSelectionWatcherScript(LABELS, { dark: false })
    for (const it of SELECTION_ITEMS) {
      expect(script).toContain(`"action":"${it.action}"`)
      // paths are escaped one layer by JSON.stringify when entering the script; compare against the escaped form
      expect(script).toContain(JSON.stringify(it.paths).slice(1, -1))
    }
    // Geometry should also have one source: adaptive width / min-width / arrow come straight from SELECTION_METRICS
    expect(SELECTION_METRICS).not.toHaveProperty('width')
    expect(SELECTION_METRICS.minWidth).toBe(300)
    expect(script).toContain(`"minWidth":${SELECTION_METRICS.minWidth}`)
    expect(script).toContain('width:max-content')
    expect(script).toContain(`"min-width:" + M.minWidth`)
    expect(script).toContain(`"arrowWidth":${SELECTION_METRICS.arrowWidth}`)
  })

  it('箭头位置指向选区并夹在卡片圆角内', () => {
    const inside = selectionArrowFor('top', 150, 100, 320)
    expect(inside).toEqual({ side: 'top', x: 50 })
    expect(selectionArrowFor('bottom', 0, 100, 320).x).toBe(SELECTION_METRICS.arrowInset)
    expect(selectionArrowFor('top', 1000, 100, 320).x).toBe(320 - SELECTION_METRICS.arrowInset)
  })

  it('输入区的内边距 / 按钮高度也从共享定义取', () => {
    const script = buildSelectionWatcherScript(LABELS, { dark: false })
    expect(script).toContain(`"editorPaddingY":${SELECTION_METRICS.editorPaddingY}`)
    expect(script).toContain(`"editorActionHeight":${SELECTION_METRICS.editorActionHeight}`)
  })
})
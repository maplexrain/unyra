/**
 * 划词菜单「唯一事实来源」的守门测试。
 *
 * 三个渲染器（文档页 React / PDF 页 React / 浏览器页注入脚本）共用一份定义，
 * 这里钉住三件事：
 * 1. 条目顺序 / 热键 / 动作名 / 图标 path 就这一套，改动必须同步过这里；
 * 2. 「了解」被筛掉时，其余三项的热键不前移（标记始终 4，文档页的 alt 键才成立）；
 * 3. 注入脚本真的从这份定义取条目与几何，而不是又抄了一遍。
 */
import { describe, expect, it } from 'vitest'
import {
  SELECTION_ITEMS,
  SELECTION_METRICS,
  builtinSelectionItems,
} from '../shared/selectionMenuDefs'
import { buildSelectionWatcherScript } from '../shared/webSelectionMenu'

const LABELS = { understand: '了解', note: '注解', ask: '询问', mark: '标记' }

describe('划词菜单共享定义', () => {
  it('四项顺序、热键、动作名唯一', () => {
    expect(SELECTION_ITEMS.map((it) => it.key)).toEqual(['understand', 'note', 'ask', 'mark'])
    expect(SELECTION_ITEMS.map((it) => it.hotkey)).toEqual([1, 2, 3, 4])
    expect(new Set(SELECTION_ITEMS.map((it) => it.action)).size).toBe(4)
  })

  it('每项都有 18×18 里的 path 片段', () => {
    for (const it of SELECTION_ITEMS) {
      expect(it.paths).toMatch(/^<path /)
      expect(it.label.length).toBeGreaterThan(0)
    }
  })

  it('了解不在屏幕上时只少一项，标记仍是 4', () => {
    const items = builtinSelectionItems({ understand: false })
    expect(items.map((it) => it.key)).toEqual(['note', 'ask', 'mark'])
    expect(items.find((it) => it.key === 'mark')?.hotkey).toBe(4)
  })

  it('注入脚本的条目与图标来自共享定义', () => {
    const script = buildSelectionWatcherScript(LABELS, { dark: false })
    for (const it of SELECTION_ITEMS) {
      expect(script).toContain(`"action":"${it.action}"`)
      // paths 进脚本时被 JSON.stringify 转义了一层，按转义后的形态比对
      expect(script).toContain(JSON.stringify(it.paths).slice(1, -1))
    }
    // 几何也只该有一份：卡片宽度直接来自 SELECTION_METRICS
    expect(script).toContain(`"width":${SELECTION_METRICS.width}`)
  })

  it('输入区的内边距 / 按钮高度也从共享定义取', () => {
    const script = buildSelectionWatcherScript(LABELS, { dark: false })
    expect(script).toContain(`"editorPaddingY":${SELECTION_METRICS.editorPaddingY}`)
    expect(script).toContain(`"editorActionHeight":${SELECTION_METRICS.editorActionHeight}`)
    expect(script).toContain('M.editorPaddingY')
    expect(script).toContain('M.editorActionHeight')
  })
})

/**
 * 副栏拖宽的性能口径（用户 2026-12-03「副栏宽度变化时存在卡顿」）。
 *
 * 两个热点，一个都不能回来：
 * 1. 拖动期间**不许写 store**：setAgentPanePct 一 emit，GroupBodyHost 的
 *    useSyncExternalStore 就把整棵 GroupBody（聊天保活层 + 页签条 + 正文）重渲染一遍，
 *    pointermove 一秒几十上百次根本扛不住。拖动只改 CSS 变量并 rAF 合帧，松手提交一次。
 * 2. 入场动画不许带 filter：大面积 brightness 每帧重绘，比 opacity/transform 贵一个量级。
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const strip = readFileSync('src/components/learn/workspace/PaneStrip.tsx', 'utf8')
const motion = readFileSync('src/styles/motion.css', 'utf8')
const css = readFileSync('src/styles/workspace.css', 'utf8')

describe('副栏拖宽的性能约束', () => {
  it('拖动不碰继承变量，只往消费元素上写 inline 几何', () => {
    // `--moji-pane-left` 是继承属性：每帧改它 = 整棵树重算样式（trace 实测 35ms/帧）
    // 静态那两处 inline 仍读变量（非拖动态）；不许出现任何「每帧写变量」
    expect(strip).not.toContain("setProperty('--moji-pane-left'")
    expect(strip).toContain('paintPaneGeometry(')
    expect(strip).toMatch(/requestAnimationFrame\(paint\)/)
  })

  it('几何写入覆盖所有吃这个变量的元素，且带 important 压过样式表', () => {
    const geom = readFileSync('src/components/learn/workspace/paneDragGeometry.ts', 'utf8')
    for (const sel of ['data-doc-right', 'data-doc-right-flex', 'data-doc-pane-sweep', 'data-doc-float', 'data-doc-left']) {
      expect(geom).toContain(`[${sel}]`)
    }
    expect(geom).toContain("'important'")
    expect(geom).toContain('margin-left')
  })

  it('最终宽度松手才提交给 store，且提交排到空闲时', () => {
    // 全文件只有松手那一处调 setAgentPanePct（move 里一次都不许有）
    expect(strip.match(/setAgentPanePct\(/g)?.length).toBe(1)
    expect(strip).toMatch(/if \(livePct !== startPct\) setAgentPanePct\(livePct\)/)
    expect(strip).toContain('window.requestIdleCallback(commit')
    // 提交渲染出去、变量值追上来之后才把几何权还给变量，避免跳回旧宽度
    expect(strip).toContain('handBackPaneGeometry(box, geom')
  })

  it('拖动期间关掉几何补间，并挂上「先别量」的门，拖完放开', () => {
    expect(strip).toContain("box.setAttribute('data-doc-resizing', '')")
    expect(strip).toContain("box.removeAttribute('data-doc-resizing')")
    expect(strip).toContain('holdLayout()')
    expect(strip).toContain('releaseLayout()')
    expect(css).toMatch(/\[data-doc-resizing\][^}]*\.moji-chat-layer\s*\{\s*transition:\s*none\s*!important/s)
  })

  it('入场正文只动 opacity / transform，不再挂 brightness 滤镜', () => {
    const body = motion.slice(motion.indexOf('@keyframes moji-pane-body-in'))
    const block = body.slice(0, body.indexOf('}', body.indexOf('}') + 1))
    expect(block).not.toContain('filter')
    expect(block).toContain('opacity')
    expect(block).toContain('transform')
  })
})

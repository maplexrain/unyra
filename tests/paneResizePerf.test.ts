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
  it('拖动只就地改 CSS 变量，最终宽度松手才提交给 store', () => {
    expect(strip).toContain("box.style.setProperty('--moji-pane-left'")
    expect(strip).toMatch(/requestAnimationFrame\(paint\)/)
    // 全文件只有松手那一处调 setAgentPanePct（move 里一次都不许有）
    expect(strip.match(/setAgentPanePct\(/g)?.length).toBe(1)
    expect(strip).toMatch(/if \(livePct !== startPct\) setAgentPanePct\(livePct\)/)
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

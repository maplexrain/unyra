/**
 * Performance baseline for pane drag-resize (user report 2026-12-03: "stutter when the
 * side pane width changes").
 *
 * Two hotspots must not come back:
 * 1. **No store writes during drag**: the moment setAgentPanePct emits, GroupBodyHost's
 *    useSyncExternalStore re-renders the whole GroupBody (chat keep-alive layer + tab strip
 *    + body); pointermove fires dozens to a hundred times per second and cannot afford that.
 *    Drag only mutates the CSS variable and batches frames via rAF, committing once on
 *    release.
 * 2. **No filter on the entry animation**: a full-area brightness repaints every frame, an
 *    order of magnitude costlier than opacity/transform.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const strip = readFileSync('src/components/learn/workspace/PaneStrip.tsx', 'utf8')
const motion = readFileSync('src/styles/motion.css', 'utf8')
const css = readFileSync('src/styles/workspace.css', 'utf8')

describe('副栏拖宽的性能约束', () => {
  it('拖动不碰继承变量，只往消费元素上写 inline 几何', () => {
    // `--moji-pane-left` is an inherited property: changing it per frame = restyle the whole tree (trace measured 35ms/frame)
    // The two static inline spots still read the variable (non-drag state); no per-frame variable write may appear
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
    // The whole file has only the release spot calling setAgentPanePct (none in move)
    expect(strip.match(/setAgentPanePct\(/g)?.length).toBe(1)
    expect(strip).toMatch(/if \(livePct !== startPct\) setAgentPanePct\(livePct\)/)
    expect(strip).toContain('window.requestIdleCallback(commit')
    // Only after the commit renders and the variable value catches up is geometry ownership handed back to the variable, avoiding a jump back to the old width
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

/**
 * 顶栏 ⇄ 副栏的形态切换要有**过渡动画**（用户 2026-12-03 追问「动画在哪」）。
 *
 * 这一版的口径：不只是右边内容淡入，两列**几何位置本身**也要沿同一条曲线走完，
 * 而且**开栏与收栏两个方向都要**——上一版把 transition 写在 `[data-doc-split] …` 里，
 * 收栏那一瞬属性先被摘掉、声明跟着消失，回程就还是硬切。
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync('src/styles/workspace.css', 'utf8')
const motion = readFileSync('src/styles/motion.css', 'utf8')

describe('页签栏形态切换的过渡动画', () => {
  it('几何过渡挂在常驻选择器上，开合两态都匹配得到', () => {
    const block = css.match(
      /\[data-doc-right-flex\],\r?\n\[data-doc-right\],\r?\n\[data-doc-float\]\s*\{\s*transition:[^}]*\}/s,
    )
    expect(block).not.toBeNull()
    expect(block![0]).toContain('margin-left 0.26s')
    expect(block![0]).toContain('left 0.26s')
    // 不能把这几层自己的 transition 只写在 [data-doc-split] 后代里
    expect(css).not.toMatch(/\[data-doc-split\]\s*\[data-doc-right-flex\]\s*\{[^}]*transition:/s)
  })

  it('聊天列随副栏开合压窄 / 铺回满宽，也有补间', () => {
    expect(css).toMatch(/\.moji-chat-layer\s*\{[^}]*transition:[^}]*left 0.26s[^}]*right 0.26s/s)
  })

  it('入场仍保留：页签条落下、正文滑入、扫描线、按钮脉冲', () => {
    expect(css).toMatch(/\[data-doc-split\] \[data-doc-pane-strip\]\s*\{[^}]*moji-pane-strip-in/s)
    expect(css).toMatch(/\[data-doc-split\] \[data-doc-right-flex\]\s*\{[^}]*moji-pane-body-in/s)
    expect(css).toMatch(/\[data-doc-split\] \[data-doc-pane-sweep\]\s*\{[^}]*moji-pane-sweep/s)
    expect(css).toMatch(/\.pane-toggle\[data-pane-toggle='pane'\] \.pane-toggle-pulse\s*\{[^}]*moji-pane-pulse/s)
    for (const name of ['moji-pane-strip-in', 'moji-pane-body-in', 'moji-pane-sweep', 'moji-pane-pulse']) {
      expect(motion).toContain(`@keyframes ${name}`)
    }
  })

  it('减动效下几何过渡直接停掉（一帧到位）', () => {
    const reduced = motion.slice(motion.indexOf('prefers-reduced-motion'))
    expect(reduced).toMatch(/\.moji-chat-layer\s*\{\s*transition:\s*none/s)
    expect(reduced).toMatch(/\[data-doc-right-flex\][^\n]*\n[^}]*transition:\s*none/s)
  })
})

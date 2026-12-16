/**
 * The top-bar ⇄ side-pane shape switch must have a transition animation (the user asked "where
 * is the animation?" on 2026-12-03; on 2026-12-04 further requested "the tab strip itself pans from
 * the old container to the target position").
 *
 * Two layers of scope:
 * - Both columns' geometric positions follow the same curve, in both open and close directions;
 * - The tab strip no longer fades in / drops in as a whole, but pans FLIP-style from the old to the
 *   new landing (workspace/tabBarMorph).
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync('src/styles/workspace.css', 'utf8')
const motion = readFileSync('src/styles/motion.css', 'utf8')
const tabBar = readFileSync('src/components/learn/TabBar.tsx', 'utf8')
const tabBarMorph = readFileSync('src/components/learn/workspace/tabBarMorph.ts', 'utf8')
const paneToggle = readFileSync(
  'src/components/learn/workspace/PaneToggle.tsx',
  'utf8',
)
const paneStrip = readFileSync('src/components/learn/workspace/PaneStrip.tsx', 'utf8')
const paneClose = readFileSync('src/components/learn/workspace/paneClose.ts', 'utf8')
const groupBody = readFileSync('src/components/learn/workspace/GroupBody.tsx', 'utf8')
const tabBarNode = readFileSync(
  'src/components/learn/workspace/workspaceTabBar.tsx',
  'utf8',
)

describe('页签栏形态切换的过渡动画', () => {
  it('几何过渡挂在常驻选择器上，开合两态都匹配得到', () => {
    const block = css.match(
      /\[data-doc-right-flex\],\r?\n\[data-doc-right\],\r?\n\[data-doc-float\]\s*\{\s*transition:[^}]*\}/s,
    )
    expect(block).not.toBeNull()
    expect(block![0]).toContain('margin-left 0.26s')
    expect(block![0]).toContain('left 0.26s')
    // These layers' own transitions must not be scoped only to [data-doc-split] descendants
    expect(css).not.toMatch(/\[data-doc-split\]\s*\[data-doc-right-flex\]\s*\{[^}]*transition:/s)
  })

  it('聊天列随副栏开合压窄 / 铺回满宽，也有补间', () => {
    expect(css).toMatch(/\.moji-chat-layer\s*\{[^}]*transition:[^}]*left 0.26s[^}]*right 0.26s/s)
  })

  it('页签栏本体用 FLIP 从旧容器平移到新落点，不再整条淡入', () => {
    // Old approach: a whole-strip `moji-pane-strip-in` at the top of the side pane, transparent then drop. It hides the just-arrived strip for half a beat.
    expect(css).not.toMatch(
      /\[data-doc-split\] \[data-doc-pane-strip\]\s*\{[^}]*animation:/s,
    )
    // The old strip position is measured before the shape switch; the new strip consumes it in the layout effect and shifts back inversely
    expect(tabBarMorph).toContain('beginTabBarMorph')
    expect(tabBarMorph).toContain('takeTabBarMorph')
    expect(tabBarMorph).toContain('translate3d')
    expect(tabBarMorph).toContain('duration: 300')
    expect(tabBar).toContain('data-tab-bar-root')
    expect(tabBar).toContain('useLayoutEffect')
    expect(tabBar).toContain('takeTabBarMorph()')
    expect(tabBar).toContain('playTabBarMorph')
    // The component may be reused when the portal swaps containers: a mount effect alone may not fire, the layout value must go into deps
    expect(tabBar).toMatch(/\}, \[layout\]\)/)
  })

  it('正文滑入、扫描线与按钮脉冲仍在', () => {
    expect(css).toMatch(/\[data-doc-split\] \[data-doc-right-flex\]\s*\{[^}]*moji-pane-body-in/s)
    expect(css).toMatch(/\[data-doc-split\] \[data-doc-pane-sweep\]\s*\{[^}]*moji-pane-sweep/s)
    expect(css).toMatch(
      /\.pane-toggle\[data-pane-toggle='pane'\] \.pane-toggle-pulse\s*\{[^}]*moji-pane-pulse/s,
    )
    for (const name of ['moji-pane-body-in', 'moji-pane-sweep', 'moji-pane-pulse']) {
      expect(motion).toContain(`@keyframes ${name}`)
    }
    expect(motion).not.toContain('@keyframes moji-pane-strip-in')
  })

  it('非智能体页也能点：不再 disabled，点下去先激活当前目标的智能体页', () => {
    expect(paneToggle).not.toContain('disabled={')
    expect(paneToggle).not.toContain('cursor-not-allowed')
    expect(paneToggle).toContain('ensureChatTab')
    expect(paneToggle).toContain('agentTeamTabIdFor')
    expect(paneToggle).toContain('ctx.activateTab(chatTabId)')
  })

  it('收回顶栏前把副栏当前页签设为全局激活（默认落到刚才打开的 tab）', () => {
    expect(paneToggle).toContain('closePaneToTab(')
    expect(paneClose).toMatch(
      /export function closePaneToTab[\s\S]*beginTabBarMorph\(\)[\s\S]*const tabId = getAgentPane\(\)\.tabId[\s\S]*activateTab\(tabId\)[\s\S]*closeAgentPane\(\)/,
    )
  })

  it('「收起副栏」搬到栏首、紧跟形态切换，且只收栏不换激活（人还在智能体页）', () => {
    // Position: second item at strip head (TabBar's afterLeading slot, after leading, before the tab row)
    expect(paneToggle).toContain('export function renderPaneClose')
    expect(tabBar).toMatch(/\{leading\}[\s\S]*\{afterLeading\}/)
    expect(tabBarNode).toMatch(
      /afterLeading:\s*split\s*\?\s*renderPaneClose\(\{[^}]*onClose:\s*closePaneStaying/,
    )
    // GroupBody keeps only one call line (that file sits at the 1000-line hard limit)
    expect(groupBody).toContain('renderWorkspaceTabBar(ctx,')
    expect(groupBody).not.toContain('renderPaneClose')
    // Responsibility: close only the side pane, do not touch global activation; close no tab at all
    const staying = paneClose.slice(paneClose.indexOf('export function closePaneStaying'))
    expect(staying).toContain('closeAgentPane()')
    expect(staying).not.toContain('activateTab')
    // The shape-switch button still sets the side pane tab as globally active; the two do not share the same close path
    expect(groupBody).not.toContain('closePaneToTab(')
    // The top-right button has moved out: PaneStrip keeps only the strip body and the resize handle
    expect(paneStrip).not.toContain('onClose')
    expect(paneStrip).not.toContain('PanelRightClose')
    expect(paneStrip).not.toContain("t('收起副栏')")
  })

  it('减动效下几何过渡与跨容器位移都直接停掉（一帧到位）', () => {
    const reduced = motion.slice(motion.indexOf('prefers-reduced-motion'))
    expect(reduced).toMatch(/\.moji-chat-layer\s*\{\s*transition:\s*none/s)
    expect(reduced).toMatch(/\[data-doc-right-flex\][^\n]*\n[^}]*transition:\s*none/s)
    expect(tabBarMorph).toContain("(prefers-reduced-motion: reduce)")
    expect(tabBarMorph).toMatch(/if \(window\.matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches\) return null/)
  })
})

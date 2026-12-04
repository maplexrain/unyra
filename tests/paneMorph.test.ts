/**
 * 顶栏 ⇄ 副栏的形态切换要有**过渡动画**（用户 2026-12-03 追问「动画在哪」；
 * 2026-12-04 进一步要求「页签栏本体从原容器平移到目标位置」）。
 *
 * 两层的口径：
 * - 两列几何位置沿同一条曲线走完，开栏与收栏两个方向都要；
 * - 页签栏不再整条淡入 / 落下，而是用 FLIP 从旧落点平移到新落点（workspace/tabBarMorph）。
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
    // 不能把这几层自己的 transition 只写在 [data-doc-split] 后代里
    expect(css).not.toMatch(/\[data-doc-split\]\s*\[data-doc-right-flex\]\s*\{[^}]*transition:/s)
  })

  it('聊天列随副栏开合压窄 / 铺回满宽，也有补间', () => {
    expect(css).toMatch(/\.moji-chat-layer\s*\{[^}]*transition:[^}]*left 0.26s[^}]*right 0.26s/s)
  })

  it('页签栏本体用 FLIP 从旧容器平移到新落点，不再整条淡入', () => {
    // 旧做法：副栏顶部整条 `moji-pane-strip-in`，先透明再落下。它会把刚飞过来的栏藏掉半拍。
    expect(css).not.toMatch(
      /\[data-doc-split\] \[data-doc-pane-strip\]\s*\{[^}]*animation:/s,
    )
    // 旧栏位置在切形态前量下，新栏在 layout effect 里消费并反向位移
    expect(tabBarMorph).toContain('beginTabBarMorph')
    expect(tabBarMorph).toContain('takeTabBarMorph')
    expect(tabBarMorph).toContain('translate3d')
    expect(tabBarMorph).toContain('duration: 300')
    expect(tabBar).toContain('data-tab-bar-root')
    expect(tabBar).toContain('useLayoutEffect')
    expect(tabBar).toContain('takeTabBarMorph()')
    expect(tabBar).toContain('playTabBarMorph')
    // portal 换容器时组件可能复用：光靠 mount effect 不一定触发，layout 值必须进依赖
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
    // 位置：栏首第二枚（TabBar 的 afterLeading 槽，排在 leading 之后、页签条之前）
    expect(paneToggle).toContain('export function renderPaneClose')
    expect(tabBar).toMatch(/\{leading\}[\s\S]*\{afterLeading\}/)
    expect(tabBarNode).toMatch(
      /afterLeading:\s*split\s*\?\s*renderPaneClose\(\{[^}]*onClose:\s*closePaneStaying/,
    )
    // GroupBody 只留一行调用（那个文件贴着 1000 行硬上限）
    expect(groupBody).toContain('renderWorkspaceTabBar(ctx,')
    expect(groupBody).not.toContain('renderPaneClose')
    // 职责：只收副栏，不碰全局激活；页签一枚都不关
    const staying = paneClose.slice(paneClose.indexOf('export function closePaneStaying'))
    expect(staying).toContain('closeAgentPane()')
    expect(staying).not.toContain('activateTab')
    // 形态切换那颗仍会把副栏页签设为全局激活，两处不共用同一个收口
    expect(groupBody).not.toContain('closePaneToTab(')
    // 右上角那颗已经搬走：PaneStrip 只剩栏本体与拖宽条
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

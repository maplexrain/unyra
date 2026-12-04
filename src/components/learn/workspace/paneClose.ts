/**
 * 「收起副栏」的两种收口（用户 2026-12-04 明确区分，两者职责不同）：
 *
 * 1. `closePaneToTab` —— **形态切换按钮**用（栏首那枚）。先记住栏的旧位置，再把右列当前
 *    正文设为全局激活，最后关副栏：栏落回顶栏后点亮的正是刚才在右列看的那一枚。
 * 2. `closePaneStaying` —— **收起副栏按钮**用（形态切换按钮右边那一枚）。只收副栏，
 *    不换激活：全局激活仍是智能体页，收完人还停在这一页；页签一枚都不关，
 *    下次拉开还从这一枚接着看。
 *
 * 放在独立模块里，GroupBody 只留一行调用——那个文件已经贴着 1000 行硬上限
 * （见 AGENTS.md），形态切换的收口逻辑不该再往里堆。
 */
import { closeAgentPane, getAgentPane } from './agentPane'
import { holdLayout, releaseLayout } from '../../../lib/layoutHold'
import { beginTabBarMorph } from './tabBarMorph'

/** 收起时的几何动画 0.26s：这段里尺寸每帧都在变，测量先跳过（留 80ms 余量，与形态切换同一口径） */
const MORPH_HOLD_MS = 340

/**
 * 收起副栏，并把副栏那枚页签变成全局激活（形态切换用）。
 * 找不到那一枚（页签被关 / 状态异常）就只收栏。
 */
export function closePaneToTab(activateTab: (tabId: string) => void): void {
  beginTabBarMorph()
  const tabId = getAgentPane().tabId
  if (tabId) activateTab(tabId)
  closeAgentPane()
}

/**
 * 只收副栏、不换激活（「收起副栏」按钮用）：人继续停在智能体页，
 * 文档页签保持关栏前的位置与激活，下次拉开原样续上。
 */
export function closePaneStaying(): void {
  beginTabBarMorph()
  holdLayout()
  closeAgentPane()
  window.setTimeout(releaseLayout, MORPH_HOLD_MS)
}

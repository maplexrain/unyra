/**
 * 这一格的**页签栏**整条怎么画——把「落点、点亮哪一枚、栏首两颗按钮」一次算好，
 * 再交给 groupTabBar 去画那同一个 <TabBar>。
 *
 * 抽出来的原因（用户 2026-12-04 加了第二颗栏首按钮之后）：栏首现在并排两颗，
 * 职责不同但必须同住一条栏：
 * - **形态切换**（renderPaneToggle）：收副栏 **并跳到正在打开的那一枚页签**；
 * - **收起副栏**（renderPaneClose）：收副栏 **但人仍停在智能体页**，页签保持原样。
 * 两颗只在副栏形态一起出现，谁配谁的口径都收在这一处，GroupBody 只留一行调用
 * （那个文件贴着 1000 行硬上限，见 AGENTS.md）。
 */
import type { ReactNode } from 'react'
import type { LearnTab } from '../../../learn/types'
import type { GroupBodyCtx } from './GroupBodyCtx'
import { renderGroupTabBar, stripActiveId } from './groupTabBar'
import { renderPaneClose, renderPaneToggle } from './PaneToggle'
import { closePaneStaying } from './paneClose'

export interface WorkspaceTabBarArgs {
  /** 这条栏上要画的页签（已过滤掉设置 / 智能体，见 stripAppPages） */
  strip: LearnTab[]
  /** 副栏自己的激活页签（副栏形态下点亮的就是它，与全局激活分离） */
  paneTabId: string | null
  /** 当前是不是副栏形态 */
  split: boolean
  /** 这一格是否焦点格（栏首两颗都只接焦点格的点击） */
  isFocused: boolean
  /** 全局激活页签（顶栏形态点亮它；正显示设置 / 智能体时为 null） */
  globalActiveId: string | null
  /** 副栏内切页签 */
  setAgentPaneTab: (tabId: string) => void
  /** 全局激活页签 */
  activateTab: (tabId: string) => void
}

export function renderWorkspaceTabBar(
  ctx: GroupBodyCtx,
  args: WorkspaceTabBarArgs,
): ReactNode {
  const { strip, paneTabId, split, isFocused, globalActiveId, setAgentPaneTab, activateTab } = args
  return renderGroupTabBar(ctx, {
    tabs: strip,
    activeId: split && paneTabId ? paneTabId : stripActiveId(strip, globalActiveId),
    onActivate: split ? setAgentPaneTab : activateTab,
    focused: isFocused,
    // 副栏形态：栏左贴边（不然页签圆角 + 内边距看着像左上角缺了一块，见 TabStrip 的 flush）
    flush: split,
    // 栏首「顶栏 ⇄ 副栏」按钮：任何页面都常驻且可点；非智能体页点下去会先切到聊天页再拉开副栏
    leading: renderPaneToggle(ctx, { on: split, enabled: isFocused }),
    // 栏首第二颗：**收起副栏**（只在副栏形态出现，紧跟形态切换）。
    // 它只收栏、人仍停在这一页，所以接 closePaneStaying 而不是形态切换那条口径
    afterLeading: split
      ? renderPaneClose({ enabled: isFocused, onClose: closePaneStaying })
      : null,
  })
}

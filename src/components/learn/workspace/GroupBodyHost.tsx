/**
 * 格子的**接线层**：`renderGroupBody` 是纯函数（全程不碰 hook），而副栏形态的状态
 * 只有 hook 拿得到，所以在这包一层订阅（见 workspace/agentPane），塞进 ctx。
 *
 * 从 GroupBody 拆出来是因为那个文件已贴着 1000 行硬上限（见 AGENTS.md）：这里加的是
 * 三条 effect 与一个 openTab 包装，属于「接线」这个域，跟正文渲染不是一回事。
 *
 * **副栏的两条不变量收在这里**（它是唯一能挂 hook 的接线层，且只渲染焦点格）：
 *
 * 1. 副栏依附在智能体页：全局激活离开智能体页（点栏首的设置入口、切到别的页签）→ 收起来。
 *    这就是「切到其他页签副栏自动关闭」，不是额外加的监听，而是结构使然；
 * 2. 副栏自己的激活页签被关掉 → 右列先换到本格还剩的那一枚；**最后一枚**也没了才收栏
 *    （2026-12-02 用户更正：只要还有页签可看，副栏就不该自己塌掉）。
 *
 * 状态改动一律放在 effect 里：渲染中改模块级信号会让同一棵树在一帧里改两次状态。
 */
import { useEffect, useSyncExternalStore } from 'react'
import { groupOf } from '../../../learn/groups'
import { readRecentTabs } from '../../../learn/resident'
import type { GroupBodyCtx } from './GroupBodyCtx'
import { closeAgentPane, getAgentPane, paneFallbackTabId, setAgentPaneTab, subscribeAgentPane } from './agentPane'
import { openIntoSidePane } from './openIntoSidePane'
import { renderGroupBody } from './GroupBody'

export function GroupBodyHost({ ctx }: { ctx: GroupBodyCtx }) {
  const pane = useSyncExternalStore(subscribeAgentPane, getAgentPane, getAgentPane)
  const group = groupOf(ctx.docs, ctx.groupId)
  const activeTab = group?.tabs.find((t) => t.id === group.active) ?? null
  const activeKind = activeTab?.ref.kind ?? null
  const paneTabAlive = Boolean(pane.tabId && group?.tabs.some((t) => t.id === pane.tabId))

  // 不变量 1 / 2
  useEffect(() => {
    if (!pane.open) return
    if (activeKind !== 'agentTeam') {
      closeAgentPane()
      return
    }
    if (paneTabAlive) return
    /*
     * 副栏那一枚被关掉了：**只有一枚都不剩才收栏**（用户 2026-12-02）。
     * 还剩页签就把右列换过去——原先这里一律收栏，于是「关掉其中一个页签」看起来
     * 像副栏自己塌了。换到哪一枚：最近看过的优先，其次这一格的第一枚。
     */
    const next = paneFallbackTabId(
      // 只看这一格**现在画在栏上**的那批（别的目标留下的页签藏着，换过去等于点了一枚看不见的页签）
      (group?.tabs ?? []).filter((t) => ctx.shownTabIds.has(t.id)),
      readRecentTabs(),
    )
    if (next) setAgentPaneTab(next)
    else closeAgentPane()
  }, [pane.open, activeKind, paneTabAlive, group, pane.tabId, ctx.shownTabIds])

  /*
   * 副栏形态下，正文里点开的引用（关系、大纲跳转、超级链接…）**开进副栏**：
   * 副栏自己的激活换成新的那枚，全局激活仍停在聊天页。非副栏形态原样直通。
   *
   * 挂在这一层（而不是在正文里再把 openTab 包一遍）：正文分支、常驻层、悬浮组、页签条
   * （含「新页签」「开网页」与拖进来的引用）拿到的都是同一个 ctx，包在这里等于全部
   * 一次到位，少一个漏改的口子——漏一处，那一路就会把全局激活带走、把副栏顺手关掉。
   */
  const paneReady = pane.open && activeKind === 'agentTeam'
  const chatTabId = activeTab?.id ?? ''
  const intoPane = (open: () => void) =>
    openIntoSidePane({ getLatest: ctx.getLatest, set: ctx.set }, { groupId: ctx.groupId, chatTabId, open })
  const paneCtx: GroupBodyCtx = {
    ...ctx,
    agentPane: pane,
    openTab: (ref, view, opts) => (paneReady ? intoPane(() => ctx.openTab(ref, view, opts)) : ctx.openTab(ref, view, opts)),
    openBlankTab: () => {
      if (!paneReady) return ctx.openBlankTab()
      let id = ''
      intoPane(() => {
        id = ctx.openBlankTab()
      })
      return id
    },
    openWebTab: (url) => (paneReady ? intoPane(() => ctx.openWebTab(url)) : ctx.openWebTab(url)),
    openChipInGroup: (groupId) => {
      const open = ctx.openChipInGroup(groupId)
      return (p) => (paneReady ? intoPane(() => open(p)) : open(p))
    },
  }
  return renderGroupBody(paneCtx)
}

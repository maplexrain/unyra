/**
 * 格子的**接线层**：`renderGroupBody` 是纯函数（全程不碰 hook），而副栏形态的状态
 * 只有 hook 拿得到，所以在这包一层订阅（见 workspace/agentPane），塞进 ctx。
 *
 * 从 GroupBody 拆出来是因为那个文件已贴着 1000 行硬上限（见 AGENTS.md）：这里加的是
 * 三条 effect 与一个 openTab 包装，属于「接线」这个域，跟正文渲染不是一回事。
 *
 * **副栏的三条不变量都收在这里**（它是唯一能挂 hook 的接线层，且只渲染焦点格）：
 *
 * 1. 副栏依附在智能体页：全局激活离开智能体页（用户点了顶栏任一页签）→ 收起来。
 *    这就是「切到其他页签副栏自动关闭」，不是额外加的监听，而是结构使然；
 * 2. 副栏自己的激活页签被关掉（或压根不在这一格里）→ 收起来，别留一栏空壳；
 * 3. 顶栏两颗应用页入口的按下态／动作从这一层发出去（见 workspace/topbarAppEntries）。
 *
 * 状态改动一律放在 effect 里：渲染中改模块级信号会让同一棵树在一帧里改两次状态。
 */
import { useEffect, useSyncExternalStore } from 'react'
import { groupOf } from '../../../learn/groups'
import type { GroupBodyCtx } from './GroupBodyCtx'
import { closeAgentPane, getAgentPane, subscribeAgentPane } from './agentPane'
import { openAgentSettingsTab } from './agentSlotTabs'
import { openIntoSidePane } from './openIntoSidePane'
import { publishActiveAppPage, publishAppPageActions } from './topbarAppEntries'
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
    if (!paneTabAlive) closeAgentPane()
  }, [pane.open, activeKind, paneTabAlive])

  // 顶栏入口的按下态：只报「现在激活的是哪一页」，设置/智能体两页之外一律 null
  const appTabId = activeTab?.id ?? ''
  useEffect(() => {
    publishActiveAppPage(
      activeKind === 'settings' || activeKind === 'agentTeam'
        ? { kind: activeKind, tabId: appTabId }
        : null,
    )
  }, [activeKind, appTabId])

  // 顶栏入口要做的动作由这一层登记（它手里有 openTab / activateTab）。
  // 别把 ctx.docs 当依赖：那会在每次 store 变化时重发一遍动作。
  const { openTab, activateTab, getLatest } = ctx
  const groupId = ctx.groupId
  useEffect(() => {
    const openAgentTeam = () => {
      const agentTab = groupOf(getLatest().docArea, groupId)?.tabs.find(
        (t) => t.ref.kind === 'agentTeam',
      )
      if (agentTab) activateTab(agentTab.id)
      else openTab({ kind: 'agentTeam' })
    }
    publishAppPageActions({
      openSettings: () => openAgentSettingsTab(openTab),
      openAgentTeam,
    })
  }, [groupId, getLatest, openTab, activateTab])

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

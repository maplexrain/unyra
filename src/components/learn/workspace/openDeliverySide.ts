/**
 * 聊天交付项的打开动作：**先把页签栏转成副栏形态，再把交付物开进去**。
 *
 * 用户 2026-12-07 更正了 12-02 的口径：点交付卡片不是「在当前栏里开一枚普通页签」，
 * 而是让聊天页留在左边、交付物在右边副栏里打开。具体开法复用 openIntoSidePane：
 * 先照常打开并激活目标页签，再把全局激活还原聊天页，最后把这枚页签交给副栏。
 *
 * 找不到聊天页（例如交付卡片被别的宿主复用）时不硬造副栏，退回普通打开。
 */
import { groupOf } from '../../../learn/groups'
import type { LearnStore } from '../../../learn/types'
import { openIntoSidePane, type SidePaneIO } from './openIntoSidePane'

export function openDeliveryInSidePane(
  io: SidePaneIO,
  args: {
    /** 聊天页所在的格子；不传时用当前焦点格 */
    groupId?: string
    open: () => void
  },
): void {
  const s: LearnStore = io.getLatest()
  const groupId = args.groupId ?? s.docArea.focus
  const group = groupOf(s.docArea, groupId)
  const chatTab =
    group?.tabs.find((tab) => tab.id === group.active && tab.ref.kind === 'agentTeam') ??
    group?.tabs.find((tab) => tab.ref.kind === 'agentTeam')

  if (!group || !chatTab) {
    args.open()
    return
  }

  openIntoSidePane(io, {
    groupId: group.id,
    chatTabId: chatTab.id,
    open: args.open,
  })
}

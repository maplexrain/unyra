/**
 * Open action for chat delivery items: **turn the tab bar into a side pane first, then open
 * the deliverable into it**.
 *
 * The user corrected the 12-02 scheme on 2026-12-07: clicking a delivery card is not 'open a
 * normal tab in the current pane'; the chat page stays on the left and the deliverable opens
 * in the right side pane. The open path reuses openIntoSidePane: open and activate the target
 * tab as usual, restore global activation to the chat page, then hand that tab to the side
 * pane.
 *
 * If the chat page cannot be found (e.g. the delivery card is reused by another host), do not
 * force a side pane; fall back to a normal open.
 */
import { groupOf } from '../../../learn/groups'
import type { LearnStore } from '../../../learn/types'
import { openIntoSidePane, type SidePaneIO } from './openIntoSidePane'

export function openDeliveryInSidePane(
  io: SidePaneIO,
  args: {
    /** The pane holding the chat page; defaults to the currently focused pane when omitted */
    groupId?: string
    /** Open the deliverable; returns the tab it landed on (see openIntoSidePane) */
    open: () => string | null | void
  },
): boolean {
  const s: LearnStore = io.getLatest()
  const groupId = args.groupId ?? s.docArea.focus
  const group = groupOf(s.docArea, groupId)
  const chatTab =
    group?.tabs.find((tab) => tab.id === group.active && tab.ref.kind === 'agentTeam') ??
    group?.tabs.find((tab) => tab.ref.kind === 'agentTeam')

  if (!group || !chatTab) {
    const openedId = args.open()
    // No chat page to hang a side pane on: still opened as a plain tab (true), or nowhere at all
    return typeof openedId === 'string' ? true : openedId !== null
  }

  return openIntoSidePane(io, {
    groupId: group.id,
    chatTabId: chatTab.id,
    open: args.open,
  })
}

/**
 * The 'open something **into the side pane**' action, shared by two entries:
 *
 * - A delivery item in chat (AgentSlot's openDelivery, see agent/DeliveryBlock);
 * - A reference opened from the side-pane body (relations, hyperlinks, etc.,
 *   GroupBody's body branch).
 *
 * Why not the plain 'open the tab first, then pull the side pane out': `openTab` has
 * only one path — 'open + activate' — while the side pane attaches to the agents page;
 * once activation moves away, the chat page is pushed out and the side pane should
 * close too. So we do it in reverse: open the tab normally (it activates), then
 * **restore global activation back to the chat page**, then hand the new tab to the
 * side pane's **own activation** (openAgentPane's tabId). Both steps write the store;
 * two sets in the same event, React renders once, the intermediate frame is not
 * visible.
 *
 * Which tab to hand over comes from the **id the opener returns**, not from "what is
 * active in the store afterwards". One click can write the store several times (a web
 * open claims tab ownership, `reconcileCurrentGoal` may converge, …); re-deriving the
 * tab name from a later snapshot is how the delivery web source used to open nothing —
 * or put a tab in the pane that the very next render folded away. Only when the caller
 * returns nothing do we fall back to the active tab of the snapshot, for older callers
 * that open 'something' without telling us what.
 *
 * Exceptions pass straight through, no restore:
 * - What opens lands in **another slot** (focus already gone away): that is 'open as
 *   a tab over there'; the side pane should not grab it;
 * - What opens is an **app page** such as settings / agents / knowledge base: these
 *   are global pages and should push the side pane out anyway (closed when switched
 *   away).
 */
import { activateIn, groupOf } from '../../../learn/groups'
import type { LearnStore } from '../../../learn/types'
import { openAgentPane } from './agentPane'

export interface SidePaneIO {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
}

export interface OpenIntoSidePaneArgs {
  /** The slot the side pane lives in */
  groupId: string
  /** The chat page in this slot (the side pane attaches to it) */
  chatTabId: string
  /**
   * The step that actually performs the 'open' (openTab / openChipRef both work). Return the tab
   * id it landed on; `''` means it opened outside the app (nothing to put in the pane); omit the
   * return to fall back to "the active tab of the store afterwards".
   */
  open: () => string | null | void
}

/** Whether the deliverable actually went into the side pane (false = plain open / external). */
export function openIntoSidePane(io: SidePaneIO, args: OpenIntoSidePaneArgs): boolean {
  const { groupId, chatTabId, open } = args
  /*
   * Record the 'global context' before opening: if `open` is a document of **another
   * goal**, openTab will `retargetNode` — moving activeGoalId / activeNodeId /
   * activeConversationId / agents tab together onto that document's goal. This
   * side-pane path's semantics are 'body in the side pane, chat page stays put', so
   * when restoring activation to the chat page below, these must be restored together
   * too.
   *
   * Restoring activation but not the goal is that state bug: the chat page is goal b's
   * agents page (conversation bucketed by b per tab), while activeGoalId stays on a —
   * agents page chats b, explorer lights a (or vice versa); two 'current goals' on one
   * screen; closing this document writes the two states separately again.
   */
  const before = io.getLatest()
  const ctx = {
    activeGoalId: before.activeGoalId,
    activeNodeId: before.activeNodeId,
    activeConversationId: before.activeConversationId,
    agentActiveTab: before.agentActiveTab,
  }
  const openedId = open()
  // '' = handled without a tab (an exam window, or WebUI handing a web link to the system
  // browser): opened, just not into a pane — the caller must not fall back and open it twice
  if (typeof openedId === 'string' && openedId === '') return true
  const after = io.getLatest()
  if (after.docArea.focus !== groupId) return false
  const group = groupOf(after.docArea, groupId)
  if (!group) return false
  const targetId = typeof openedId === 'string' && openedId ? openedId : group.active
  const opened = group.tabs.find((t) => t.id === targetId)
  if (!opened) return false
  if (
    opened.ref.kind === 'agentTeam' ||
    opened.ref.kind === 'settings' ||
    opened.ref.kind === 'knowledge'
  )
    return false
  if (opened.id === chatTabId) return false
  io.set({ ...after, ...ctx, docArea: activateIn(after.docArea, groupId, chatTabId) })
  openAgentPane(opened.id)
  return true
}
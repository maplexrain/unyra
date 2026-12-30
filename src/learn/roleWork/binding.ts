/**
 * Live ledger for channel strong association: 'which channel this turn's agent loop started
 * from'.
 *
 * Rule (aligned with the product wording): associate where it started from. At the start of
 * each role loop turn, the host folds the inbound envelope (ChannelStamp) into a ChannelLink
 * written here; channel messages the workspace emits / updates automatically (e.g. browser
 * window bubbles) and the work status panel all recognize only this association.
 *
 * Lifetime: 'start of this loop turn -> before the next loop turn starts'. So this only
 * overwrites at the start, and does not clear 'when the loop ends': between one turn's close-out
 * and the next turn's start, programs must still be able to resend messages along the same
 * association (e.g. work still running, browser still moving). It is replaced when the next
 * turn comes in from another channel.
 *
 * Memory only: association is not a persistent property; the first loop after restart rewrites
 * it. work copies a snapshot into WorkSession at creation (see agent/work/manager), which
 * outlives this live ledger.
 */
import type { ChannelLink, ChannelStamp } from '../../agent/types'

const links = new Map<string, ChannelLink>()

/** Inbound envelope -> association. With no envelope (a turn opened directly by the user clicking a button), treat as the private chat channel */
export function linkOfStamp(stamp: ChannelStamp | undefined, now = Date.now()): ChannelLink {
  if (!stamp) return { channel: 'user', since: now }
  return {
    channel: stamp.channel,
    ...(stamp.goalId ? { goalId: stamp.goalId } : {}),
    ...(stamp.threadId ? { threadId: stamp.threadId } : {}),
    ...(stamp.threadRootId ? { threadRootId: stamp.threadRootId } : {}),
    since: now,
  }
}

/** Written at loop start (overwrites the previous turn's) */
export function setConversationLink(conversationId: string, link: ChannelLink): void {
  if (!conversationId) return
  links.set(conversationId, link)
}

export function conversationLink(conversationId: string): ChannelLink | undefined {
  return links.get(conversationId)
}

/** Remove when the session is deleted / test teardown */
export function clearConversationLink(conversationId: string): void {
  links.delete(conversationId)
}

/**
 * Whether the panel / bubble should appear on this channel:
 * - Compare association by channel kind (user private / group chat / agent / work);
 * - When both sides have a goal, compare the goal next (group chats split by goal);
 * - When both sides have a comment thread, compare the thread next (a task started in this
 *   thread replies only to this thread).
 *
 * Legacy data has no link: treat all as 'showable anywhere', so historical work panels do not
 * vanish in bulk after upgrade.
 */
export function linkMatchesChannel(
  link: ChannelLink | undefined,
  view: (Pick<ChannelLink, 'channel'> & Partial<Omit<ChannelLink, 'channel'>>) | undefined,
): boolean {
  if (!link) return true
  if (!view) return true
  if (link.channel !== view.channel) return false
  if (link.groupId && view.groupId && link.groupId !== view.groupId) return false
  if (link.goalId && view.goalId && link.goalId !== view.goalId) return false
  if (link.threadId && view.threadId && link.threadId !== view.threadId) return false
  return true
}

/**
 * Role panel rule: whether this work should appear on 'its own page' (thinking message list +
 * right-side work status panel).
 *
 * It differs from linkMatchesChannel in one thing: **no channel-kind comparison**. This is not
 * loosening discipline, but the original criterion would hide the whole set of works on this
 * page —
 *
 * - work's link is the inbound snapshot of the turn that **created it** (see `link()` in
 *   agent/work/manager);
 * - but one role's same session is woken in rotation by private input, group @, and work
 *   replies. Under the new architecture, dispatching almost always happens in the group-chat
 *   turn (the user @ it, then it calls `api.work.send`), so the snapshot lands as
 *   `channel: 'group'`;
 * - yet the panel compares everything against `{ channel: 'user' }`, so 'works dispatched in
 *   the group chat' vanish in bulk on the role page: no work row in the thinking timeline, and
 *   the right status panel empty — and these two are the only entries where the user can see,
 *   open, and stop a work.
 *
 * So this page compares only by **goal ownership**: works of the same goal belong to this page;
 * cross-goal ones are hidden. The real 'which channel a message should reply to' is the
 * channel criterion's job (group bubbles, comment threads), unrelated to here.
 */
export function linkInRolePanel(link: ChannelLink | undefined, goalId: string | null | undefined): boolean {
  if (!link) return true
  if (!goalId) return true
  if (link.goalId && link.goalId !== goalId) return false
  return true
}

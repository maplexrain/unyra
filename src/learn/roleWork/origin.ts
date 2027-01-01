/**
 * This loop turn's **origin channel** (originContext): which channel the role should reply to,
 * bound by the Runtime.
 *
 * Previously `chat.send` guessed the channel from 'the latest inbound message that is not a
 * work' — when the user dispatched in a group and someone said something in direct chat mid-way,
 * the delivery came back and was blocked to 'must go via the group channel'. A channel is a
 * fact at dispatch time, not a probability inferred on receipt: the work reply envelope carries
 * `originContext`, which beats any inbound order.
 *
 * Criteria (scan the channel stream from newest to oldest):
 * 1. Work inbound carrying `originContext` -> use it directly (this is the dispatch source of
 *    the current turn);
 * 2. Agent inbound with `replyMode = internal_assist` -> internal collaboration RPC, reply
 *    only to the delegator;
 * 3. Any other external inbound (user / group / agent) -> it is the origin;
 * 4. No external inbound at all -> no origin (do not block).
 */
import type { ChannelMessage, ChannelKind, ReplyMode } from '../../agent/types'

export interface ActiveOrigin {
  /** Which channel this turn came from */
  channel: ChannelKind
  /** Visible to the user, or reply only to the delegator */
  replyMode: ReplyMode
  /** Origin role on the agent channel (reply to it on internal_assist) */
  delegatorRoleId?: string
  /** Origin envelope id (in a group chat this is the id you see, usable verbatim for threadId inference) */
  originMessageId?: string
}

export function activeOriginOf(channels: ChannelMessage[] | undefined): ActiveOrigin | null {
  for (const message of [...(channels ?? [])].reverse()) {
    if (message.direction !== 'in') continue
    if (message.kind === 'work') {
      // Work reply: it remembers who it did the work for; trust it directly, do not guess further
      if (message.originContext) {
        return {
          channel: message.originContext.channel,
          replyMode: message.originContext.replyMode,
          ...(message.originContext.delegatorRoleId ? { delegatorRoleId: message.originContext.delegatorRoleId } : {}),
          ...(message.originContext.originMessageId ? { originMessageId: message.originContext.originMessageId } : {}),
        }
      }
      // Legacy data has no originContext: work is not an external origin; keep looking back
      continue
    }
    return {
      channel: message.kind,
      replyMode: message.replyMode ?? 'user_facing',
      ...(message.kind === 'agent' ? { delegatorRoleId: message.from.id } : {}),
      originMessageId: message.id,
    }
  }
  return null
}

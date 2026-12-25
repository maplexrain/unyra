/**
 * Pure helpers behind one mind entry: which channel it came from, who speaks to whom, how a
 * message splits into units, and which direction a work hand-off goes.
 *
 * They live apart from the components so the row file only exports components (fast refresh), and
 * so the work episode can reuse the exact same splitting rules as an ordinary message.
 */
import type { AgentPart, ConversationMessage } from '../../../agent/types'
import type { InjectItem, PartItem } from './partGroups'
import { flattenParts } from './partGroups'
import { currentUserName } from '../../../learn/roleWork/channels'

export type MindChannelKey = 'user' | 'agent' | 'group' | 'work' | 'reply'

/** Channel → rail colour + the word printed on the identity line (no filled pill any more) */
export const MIND_CHANNEL_STYLE: Record<MindChannelKey, { label: string; dot: string; text: string }> = {
  user: { label: 'User', dot: 'bg-sky-500/80', text: 'text-sky-700/90' },
  agent: { label: 'Agent', dot: 'bg-violet-500/80', text: 'text-violet-700/90' },
  group: { label: 'Group', dot: 'bg-teal-500/80', text: 'text-teal-700/90' },
  work: { label: 'Work', dot: 'bg-amber-500/85', text: 'text-amber-700/90' },
  reply: { label: 'Reply', dot: 'bg-seal/80', text: 'text-seal-deep' },
}

/** Which work this message belongs to in the mind list; display marker only, not part of the context */
export interface MindWorkMessageMeta {
  id: string
  name: string
}

export function fromNameOf(
  m: ConversationMessage,
  agentName: string,
  fallback: string,
  work?: MindWorkMessageMeta,
): string {
  return work
    ? work.name
    : m.channel?.from.name?.trim() || (m.role === 'user' ? currentUserName() : agentName || fallback)
}

export function toNameOf(m: ConversationMessage, agentName: string, work?: MindWorkMessageMeta): string {
  return work ? agentName : m.channel?.to.name?.trim() || ''
}

export function channelKeyOf(m: ConversationMessage, work?: MindWorkMessageMeta): MindChannelKey {
  return work ? 'work' : m.channel?.channel ?? (m.role === 'user' ? 'user' : 'reply')
}

export function isExternal(m: ConversationMessage, work?: MindWorkMessageMeta): boolean {
  return Boolean(work) || Boolean(m.channel && m.channel.from.kind !== 'user')
}

/**
 * Send/receive direction in the work channel: the task the role assigns to the work and the
 * deliverable the work sends back are two different things and must stay tellable apart.
 */
export type WorkTransfer = 'work-in' | 'work-out'

export function workTransferOf(m: ConversationMessage): WorkTransfer | null {
  const from = m.channel?.from.kind
  const to = m.channel?.to.kind
  if (from === 'role' && to === 'work') return 'work-in'
  if (from === 'work' && to === 'role') return 'work-out'
  return null
}

/** Smallest display unit split out of a message; `null` for messages with no part at all */
export type MindUnitItem = PartItem | null

export function unitsOf(m: ConversationMessage, prelude: InjectItem[] | undefined): MindUnitItem[] {
  const items = flattenParts(m.parts, prelude)
  return items.length ? items : [null]
}

export function partOf(item: MindUnitItem): AgentPart | null {
  return item && item.type !== 'inject' ? item : null
}

export function unitMessage(
  m: ConversationMessage,
  part: AgentPart | null,
  first: boolean,
  last: boolean,
): ConversationMessage {
  return {
    ...m,
    parts: part ? [part] : [],
    // Attachments and references hang on the first row only; the delivery marker on the last, so
    // the parts of one message never repeat them.
    images: first ? m.images : undefined,
    files: first ? m.files : undefined,
    quote: first ? m.quote : undefined,
    delivery: last ? m.delivery : undefined,
    usage: undefined,
  }
}
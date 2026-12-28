/**
 * Work -> role delivery core (channel 'work').
 *
 * Two host entries reach the same role context:
 * - work sandbox `host.send` (validated full delivery, see learn/ops/host.ts);
 * - WorkManager progress/outcome callbacks (`deliverToRole`, see learn/useAgent/session.ts).
 * They differ only in who prepared the text/delivery/manifest; the inbound envelope, channel
 * stamp (origin context / reply nature), and `deliverInbound` call must stay identical.
 */
import type { ChannelMessage, WorkSession } from '../../agent/types'
import { inboundEnvelope, peerOf } from './channels'
import { deliverInbound } from './dispatch'

export interface WorkInboundDelivery {
  work: Pick<WorkSession, 'id' | 'name' | 'roleId' | 'roleConversationId'>
  roleName: string
  text: string
  auto?: boolean
  extra?: ChannelMessage['extra']
  delivery?: ChannelMessage['delivery']
  /** 'discuss' / 'handoff' for non-delivery replies; undefined for normal delivery */
  workKind?: 'discuss' | 'handoff'
  internalNotes?: string
  originContext?: ChannelMessage['originContext']
  /** Divider label (quoted work replies); omitted when undefined */
  mark?: string
}

export function deliverWorkInbound(input: WorkInboundDelivery): void {
  const from = peerOf('work', input.work.id, input.work.name)
  const to = peerOf('agent', input.work.roleId, input.roleName)
  const envelope = inboundEnvelope({
    channel: 'work',
    from,
    to,
    text: input.text,
    ...(input.auto ? { auto: true } : {}),
    ...(input.extra ? { extra: input.extra } : {}),
    ...(input.delivery ? { delivery: input.delivery } : {}),
    ...(input.workKind ? { workKind: input.workKind } : {}),
    ...(input.internalNotes ? { internalNotes: input.internalNotes } : {}),
    ...(input.originContext ? { originContext: input.originContext } : {}),
  })
  deliverInbound(
    {
      conversationId: input.work.roleConversationId,
      role: input.work.roleId,
      text: input.text,
      stamp: {
        channel: 'work',
        from,
        to,
        ts: envelope.ts,
        envelopeId: envelope.id,
        ...(input.delivery ? { delivery: input.delivery } : {}),
        ...(input.originContext ? { originContext: input.originContext } : {}),
        ...(input.workKind ? { workKind: input.workKind } : {}),
        ...(input.originContext?.replyMode === 'internal_assist' ? { replyMode: 'internal_assist' as const } : {}),
      },
      envelopeId: envelope.id,
      ...(input.delivery ? { delivery: input.delivery } : {}),
      ...(input.mark ? { mark: input.mark } : {}),
    },
    envelope,
  )
}
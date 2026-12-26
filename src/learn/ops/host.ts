/**
 * work's single return channel: host.send.
 *
 * The receiving role is fixed to the role that created this work (bound by closure, the model
 * cannot change it); deliveries enter the role's Work channel stream, start a role turn when
 * idle, and are injected at jump boundaries while running.
 *
 * This is an isomorphic implementation of hostApi in `agent/work/manager.ts`: if the protocol
 * changes in one place, this one must follow, otherwise the admin surface and runtime surface
 * fork (the same host.send gives different replies at the two entries).
 */
import type { AgentProfileId } from '../../agent/agentProfile'
import type { ChannelPeer, ConversationMessage, WorkSession } from '../../agent/types'
import type { HostCallResult, HostSandboxApi, HostSendInput } from '../../agent/roleWork/types'
import { deliveryDiff, emptyDelivery, hasDelivery, mergeDelivery, renderDeliveryManifest, type DeliveryRecord } from '../../agent/delivery'
import { validateDeliverySubmission } from '../../agent/deliverySchema'
import { inboundEnvelope, kindMarkOf, peerOf } from '../roleWork/channels'
import { deliverInbound } from '../roleWork/dispatch'

export interface HostOpsDeps {
  work: WorkSession
  roleName: string
  /** Message id in the role session (used when host.send points back at the task) */
  roleMessage: (messageId: string) => ConversationMessage | null
  appendChannel: (conversationId: string, msg: ReturnType<typeof inboundEnvelope>) => void
}

export function createHostOps(deps: HostOpsDeps): HostSandboxApi {
  return {
    send: (input: HostSendInput): HostCallResult => {
      const text = input.text.trim()
      if (!text) return { ok: false, code: 'WORK_SEND_EMPTY', error: 'host.send needs text (the full delivery)' }
      const messageId = input.messageId?.trim()
      if (messageId && !deps.roleMessage(messageId)) {
        return { ok: false, code: 'WORK_SEND_EMPTY', error: 'Message "' + messageId + '" not found in the role conversation' }
      }
      // Reply nature: discuss / handoff only enter context, not a delivery (the role must not be misjudged as closed out)
      const kind = input.kind === 'discuss' || input.kind === 'handoff' ? input.kind : 'delivery'
      if (kind === 'handoff' && !input.handoff?.missingCapability?.trim()) {
        return {
          ok: false,
          code: 'WORK_SEND_EMPTY',
          error: 'kind: "handoff" must carry handoff.missingCapability: state which capability is missing.',
        }
      }
      // Input strict validation happens at the call site: a wrong shape returns an error code immediately, so the model can fix it on one rexecute
      const checked = input.delivery === undefined ? null : validateDeliverySubmission(input.delivery)
      if (checked && !checked.ok) return { ok: false, code: 'DELIVERY_SCHEMA_INVALID', error: checked.error }
      const added = checked?.value
      const before = deps.work.delivery
      let merged = before
      if (added) {
        merged = mergeDelivery(
          merged ? { files: [...merged.files], sources: [...merged.sources] } : emptyDelivery(),
          added,
        )
      }
      const diff = added && merged ? deliveryDiff(before, merged) : undefined
      let deduped: DeliveryRecord | undefined
      if (added && merged && !(diff && hasDelivery(diff))) {
        // Re-sending already-registered paths yields no new diff; re-surface existing entries so the message stays forwardable.
        const files = merged.files.filter((f) => added.files.some((a) => a.path === f.path || (!!a.nodeId && a.nodeId === f.nodeId)))
        const sources = merged.sources.filter((s) => added.sources.some((a) => a.url === s.url))
        if (files.length || sources.length) deduped = { files, sources }
      }
      const shown = diff && hasDelivery(diff) ? diff : deduped
      const body = shown ? text + '\n\n' + renderDeliveryManifest(shown) : text
      const from: ChannelPeer = peerOf('work', deps.work.id, deps.work.name)
      const to: ChannelPeer = peerOf('agent', deps.work.roleId as AgentProfileId, deps.roleName)
      const origin = deps.work.origin
      const envelope = inboundEnvelope({
        channel: 'work',
        from,
        to,
        text: body,
        ...(shown ? { delivery: shown } : {}),
        ...(kind !== 'delivery' ? { workKind: kind } : {}),
        ...(input.internalNotes?.trim() ? { internalNotes: input.internalNotes.trim() } : {}),
        ...(origin ? { originContext: origin } : {}),
      })
      deliverInbound(
        {
          conversationId: deps.work.roleConversationId,
          role: deps.work.roleId,
          text: body,
          stamp: {
            channel: 'work',
            from,
            to,
            ts: envelope.ts,
            envelopeId: envelope.id,
            ...(shown ? { delivery: shown } : {}),
            ...(origin ? { originContext: origin } : {}),
            ...(kind !== 'delivery' ? { workKind: kind } : {}),
            ...(origin?.replyMode === 'internal_assist' ? { replyMode: 'internal_assist' as const } : {}),
          },
          envelopeId: envelope.id,
          ...(shown ? { delivery: shown } : {}),
          ...(messageId ? { mark: kindMarkOf(kind === 'delivery' ? undefined : kind) } : {}),
        },
        envelope,
      )
      return {
        ok: true,
        delivered: kind === 'delivery',
        ...(kind !== 'delivery' ? { queued: true } : {}),
        deliveryAccepted: {
          attached: !!shown,
          files: shown?.files.length ?? 0,
          sources: shown?.sources.length ?? 0,
          cumulativeFiles: merged?.files.length ?? 0,
          cumulativeSources: merged?.sources.length ?? 0,
          ...(deduped ? { deduped: true } : {}),
        },
        // thisCall counts only this diff; files / sources keep cumulative values for backward compatibility with older callers
        thisCall: { files: shown?.files.length ?? 0, sources: shown?.sources.length ?? 0 },
        cumulative: { files: merged?.files.length ?? 0, sources: merged?.sources.length ?? 0 },
        files: merged?.files.length ?? 0,
        sources: merged?.sources.length ?? 0,
        ...(kind !== 'delivery' ? { kind } : {}),
      }
    },
  }
}

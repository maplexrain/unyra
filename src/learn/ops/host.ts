/**
 * work 的唯一回传通道：host.send。
 *
 * 接收 role 固定为创建这个 work 的 role（由闭包绑定，模型改不了）；
 * 交付进 role 的 Work 通道流水，空闲就起 role 一轮，运行中排到跳边界注入。
 *
 * 与 `agent/work/manager.ts` 的 hostApi 是**同构实现**：一处改协议，这里必须同步，
 * 否则管理员面与运行时面行为分叉（同一条 host.send 在两个入口给出不同回执）。
 */
import type { AgentProfileId } from '../../agent/agentProfile'
import type { ChannelPeer, ConversationMessage, WorkSession } from '../../agent/types'
import type { HostCallResult, HostSandboxApi, HostSendInput } from '../../agent/roleWork/types'
import { deliveryDiff, emptyDelivery, hasDelivery, mergeDelivery, renderDeliveryManifest } from '../../agent/delivery'
import { validateDeliverySubmission } from '../../agent/deliverySchema'
import { inboundEnvelope, kindMarkOf, peerOf } from '../roleWork/channels'
import { deliverInbound } from '../roleWork/dispatch'

export interface HostOpsDeps {
  work: WorkSession
  roleName: string
  /** role 会话里的消息 id（host.send 回指任务时用） */
  roleMessage: (messageId: string) => ConversationMessage | null
  appendChannel: (conversationId: string, msg: ReturnType<typeof inboundEnvelope>) => void
}

export function createHostOps(deps: HostOpsDeps): HostSandboxApi {
  return {
    send: (input: HostSendInput): HostCallResult => {
      const text = input.text.trim()
      if (!text) return { ok: false, code: 'WORK_SEND_EMPTY', error: 'host.send 需要 text（交付全文）' }
      const messageId = input.messageId?.trim()
      if (messageId && !deps.roleMessage(messageId)) {
        return { ok: false, code: 'WORK_SEND_EMPTY', error: 'role 会话里找不到消息「' + messageId + '」' }
      }
      // 回包性质：discuss / handoff 只进上下文，不算交付（role 不能被误判为已收口）
      const kind = input.kind === 'discuss' || input.kind === 'handoff' ? input.kind : 'delivery'
      if (kind === 'handoff' && !input.handoff?.missingCapability?.trim()) {
        return {
          ok: false,
          code: 'WORK_SEND_EMPTY',
          error: 'kind: "handoff" 必须带 handoff.missingCapability：说清缺哪项能力。',
        }
      }
      // 入参强校验在调用口完成：形状写错当场回错误码，模型 rexecute 一次就能改对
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
      const shown = diff && hasDelivery(diff) ? diff : undefined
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
        // thisCall 只数本次 diff；files / sources 保留累计值以兼容旧调用方
        thisCall: { files: shown?.files.length ?? 0, sources: shown?.sources.length ?? 0 },
        cumulative: { files: merged?.files.length ?? 0, sources: merged?.sources.length ?? 0 },
        files: merged?.files.length ?? 0,
        sources: merged?.sources.length ?? 0,
        ...(kind !== 'delivery' ? { kind } : {}),
      }
    },
  }
}

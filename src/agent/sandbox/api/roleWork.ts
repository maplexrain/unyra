/**
 * Assembly of the three role-work api groups: the role's work.* / chat.*, and the work's
 * host.*.
 * The concrete implementation is injected by the host (learn/ops/work, learn/ops/chat,
 * learn/ops/host); this layer only cleans parameters and collects errors into ordinary
 * receipts, avoiding handing a stack to the model.
 */
import { asRecord, asText } from '../refs'
import { wrapApi } from '../wrap'
import type { SandboxCall, SandboxOptions } from '../types'
import type { ChatAttachmentInput, ChatSendInput, WorkSendInput } from '../../roleWork/types'
import { normalizeMessageTitle } from '../../roleWork/messageTitle'
import { normalizeSuggest } from '../../roleWork/suggest'

function cleanMentions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const item of raw) {
    const id = asText(item).trim()
    if (id && !out.includes(id)) out.push(id)
  }
  return out
}

const ATTACH_IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp|avif)(?:[?#].*)?$/i

function cleanAttachments(raw: unknown): ChatAttachmentInput[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: ChatAttachmentInput[] = []
  for (const item of raw.slice(0, 4)) {
    // The model often passes a plain string array directly: ["https://…/a.jpg"]. The old logic only accepted objects, so the whole attachment was silently dropped.
    if (typeof item === 'string') {
      const value = item.trim()
      if (!value) continue
      const image = /^(?:https?:|moji:static\/)/i.test(value) || ATTACH_IMAGE_EXT.test(value)
      out.push(image ? { image: value } : { file: value })
      continue
    }
    const a = asRecord(item)
    const image = asText(a.image).trim() || asText(a.url).trim()
    const file = asText(a.file).trim()
    const name = asText(a.name).trim()
    if (!image && !file) continue
    const bytes = typeof a.bytes === 'number' && Number.isFinite(a.bytes) ? a.bytes : undefined
    const mime = asText(a.mime).trim()
    out.push({
      ...(image ? { image } : {}),
      ...(file ? { file } : {}),
      ...(name ? { name } : {}),
      ...(bytes !== undefined ? { bytes } : {}),
      ...(mime ? { mime } : {}),
    })
  }
  return out.length ? out : undefined
}

export function installRoleWork(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  if (opts.work) {
    const work = opts.work
    wrapApi(api, 'work.list', async () => {
      try {
        return { works: await work.list() }
      } catch (e) {
        return { works: [], error: e instanceof Error ? e.message : String(e) }
      }
    }, log)
    wrapApi(api, 'work.status', async (args) => {
      const id = asText(args[0]).trim()
      if (!id) return { error: 'work.status 需要 id（用 work.list() 取，不要用显示名）' }
      try {
        return await work.status(id)
      } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) }
      }
    }, log)
    wrapApi(api, 'work.stop', async (args) => {
      const id = asText(args[0]).trim()
      if (!id) return { ok: false, error: 'work.stop 需要 id（用 work.list() 取，不要用显示名）' }
      try {
        return await work.stop(id)
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    }, log)
    wrapApi(api, 'work.create', async (args) => {
      const a = asRecord(args[0])
      try {
        return await work.create({ ...(asText(a.name).trim() ? { name: asText(a.name).trim() } : {}) })
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    }, log)
    wrapApi(api, 'work.kill', async (args) => {
      const id = asText(args[0]).trim()
      if (!id) return { ok: false, error: 'work.kill 需要 id（用 work.list() 取，不要用显示名）' }
      try {
        return await work.kill(id)
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    }, log)
    wrapApi(api, 'work.send', async (args) => {
      const a = asRecord(args[0])
      const id = asText(a.id).trim()
      const text = asText(a.text).trim()
      const messageId = asText(a.messageId).trim()
      /*
       * Verbatim-passthrough input: `refMessageIds` accepts an array and also tolerates a single
       * string (the model often writes it that way). Here only the shape is cleaned, not the
       * content — the original text is fetched by id on demand by the host; the role cannot rewrite
       * it on the protocol.
       */
      const refMessageIds = Array.isArray(a.refMessageIds)
        ? a.refMessageIds.map((item) => asText(item).trim()).filter(Boolean)
        : asText(a.refMessageIds).trim()
          ? [asText(a.refMessageIds).trim()]
          : []
      const replyMode = a.replyMode === 'internal_assist' ? ('internal_assist' as const) : undefined
      const workflowRaw = asRecord(a.workflow)
      const workflowId = asText(workflowRaw.id).trim()
      const workflowParams: Record<string, string | number> = {}
      for (const [key, value] of Object.entries(asRecord(workflowRaw.params))) {
        if (typeof value === 'string' || typeof value === 'number') workflowParams[key] = value
      }
      const workflow = workflowId ? { id: workflowId, ...(Object.keys(workflowParams).length ? { params: workflowParams } : {}) } : undefined
      if (!id) return { ok: false, error: 'work.send 需要 id（用 work.list() 取，不要用显示名）' }
      // The workflow itself is the task declaration: text / refMessageIds may be omitted; work creates the task automatically
      if (!text && !refMessageIds.length && !messageId && !workflow) {
        return {
          ok: false,
          code: 'WORK_SEND_EMPTY',
          error: 'work.send 需要 text、refMessageIds 或 workflow 之一；要转原话就传 refMessageIds: [消息id]',
        }
      }
      const input: WorkSendInput = {
        id,
        ...(text ? { text } : {}),
        ...(refMessageIds.length ? { refMessageIds } : {}),
        ...(messageId ? { messageId } : {}),
        ...(workflow ? { workflow } : {}),
        ...(replyMode ? { replyMode } : {}),
      }
      try {
        return await work.send(input)
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    }, log)
  }

  if (opts.chat) {
    const chat = opts.chat
    wrapApi(api, 'chat.send', async (args) => {
      const a = asRecord(args[0])
      const channel = asText(a.channel).trim()
      const rawText = asText(a.text)
      const trimmedText = rawText.trim()
      // The group-chat @ separator is the space after the name: that trailing space must not be trimmed off.
      const text = trimmedText && /[ \u3000]$/.test(rawText) ? trimmedText + ' ' : trimmedText
      const to = asText(a.to).trim()
      const messageId = asText(a.messageId).trim()
      const deliveryFrom = asText(a.deliveryFrom).trim()
      const title = normalizeMessageTitle(a.title)
      const suggest = normalizeSuggest(a.suggest)
      const cc = cleanMentions(a.cc)
      const mention = asText(a.mention).trim()
      const silent = a.silent === true
      const final = a.final === true
      // Collaboration mode: accepts only these two literals; any other spelling counts as user_facing (do not drop the message on the user over a typo)
      const replyMode = a.replyMode === 'internal_assist' ? ('internal_assist' as const) : undefined
      if (channel !== 'user' && channel !== 'agent' && channel !== 'work' && channel !== 'group') {
        return { ok: false, error: 'chat.send 的 channel 只能是 user / agent / work / group' }
      }
      if (silent && channel !== 'agent' && channel !== 'group') {
        return { ok: false, error: 'chat.send 的 silent 只支持 agent / group 通道（进度汇报用）' }
      }
      if (!text && !messageId) return { ok: false, error: 'chat.send 需要 text 或 messageId' }
      if (channel === 'agent' && !to) return { ok: false, error: 'chat.send 到 agent 通道需要 to（目标 role id）' }
      if (channel === 'work' && !to) return { ok: false, error: 'chat.send 到 work 通道需要 to（work 会话 id，不是显示名）' }
      if (mention && channel !== 'group') return { ok: false, error: 'chat.send 的 mention 只用于 group 通道（唯一激活目标）' }
      if (suggest?.length && channel !== 'user' && channel !== 'group') {
        return { ok: false, error: 'chat.send 的 suggest 只用于 user / group 对外通道' }
      }
      const attachments = cleanAttachments(a.attachments)
      const input: ChatSendInput = {
        channel,
        text,
        ...(title ? { title } : {}),
        ...(suggest ? { suggest } : {}),
        ...(to ? { to } : {}),
        ...(cc.length ? { cc } : {}),
        ...(mention ? { mention } : {}),
        ...(messageId ? { messageId } : {}),
        ...(deliveryFrom ? { deliveryFrom } : {}),
        ...(attachments ? { attachments } : {}),
        ...(silent ? { silent: true } : {}),
        ...(final ? { final: true } : {}),
        ...(replyMode ? { replyMode } : {}),
      }
      try {
        return await chat.send(input)
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    }, log)
  }

  if (opts.host) {
    const host = opts.host
    wrapApi(api, 'host.send', async (args) => {
      const a = asRecord(args[0])
      const text = asText(a.text).trim()
      const messageId = asText(a.messageId).trim()
      const delivery = a.delivery && typeof a.delivery === 'object' ? a.delivery : undefined
      /*
       * Reply nature and internal note: this is the only basis when the role is later asked "why
       * did you change it this way".
       * kind accepts only these three literals; any other spelling counts as delivery (prefer to
       * count as delivery rather than drop the answer).
       */
      const kind =
        a.kind === 'discuss' ? ('discuss' as const) : a.kind === 'handoff' ? ('handoff' as const) : undefined
      const internalNotes = asText(a.internalNotes).trim()
      const handoffRaw = asRecord(a.handoff)
      const missingCapability = asText(handoffRaw.missingCapability).trim()
      const handoff = missingCapability
        ? {
            missingCapability,
            ...(asText(handoffRaw.suggestedRole).trim() ? { suggestedRole: asText(handoffRaw.suggestedRole).trim() } : {}),
            ...(asText(handoffRaw.expectedResult).trim()
              ? { expectedResult: asText(handoffRaw.expectedResult).trim() }
              : {}),
          }
        : undefined
      if (!text) return { ok: false, code: 'WORK_SEND_EMPTY' as const, error: 'host.send 需要 text（交付全文）' }
      // handoff must carry the minimal facts: which capability is missing. This is semantics, not format fussiness — the role relies on it to decide what to supplement
      if (kind === 'handoff' && !handoff) {
        return {
          ok: false,
          code: 'WORK_SEND_EMPTY' as const,
          error: 'kind: "handoff" 必须带 handoff.missingCapability（缺哪项能力）+ text 说明现状。',
        }
      }
      try {
        return await host.send({
          text,
          ...(messageId ? { messageId } : {}),
          ...(delivery ? { delivery } : {}),
          ...(kind ? { kind } : {}),
          ...(internalNotes ? { internalNotes } : {}),
          ...(handoff ? { handoff } : {}),
          ...(a.extra && typeof a.extra === 'object' ? { extra: a.extra as ChatSendInput['extra'] } : {}),
        })
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    }, log)
  }
}

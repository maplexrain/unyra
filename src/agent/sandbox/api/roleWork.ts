/**
 * Assembly of the three role-work api groups: the role's work.* / chat.*, and the work's
 * host.*.
 * The concrete implementation is injected by the host (learn/ops/work, learn/ops/chat,
 * learn/ops/host); this layer only cleans parameters and collects errors into ordinary
 * receipts, avoiding handing a stack to the model.
 */
import { asRecord, asText } from '../refs'
import { wrapApi } from '../wrap'
import type { ApiModuleContext } from '../core/contract'
import { legacyApiModuleContext } from '../../executeApi/services'
import type { SandboxCall, SandboxOptions } from '../types'
import type { ChatAttachmentInput, ChatSendInput, HostSendInput, WorkSendInput } from '../../roleWork/types'
import { normalizeMessageTitle } from '../../roleWork/messageTitle'
import { normalizeMessageTags } from '../../roleWork/messageTags'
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
      const image = /^(?:https?:|moji:static\/|@files\/)/i.test(value) || ATTACH_IMAGE_EXT.test(value)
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

export function installRoleWorkModule(ctx: ApiModuleContext): void {
  const work = ctx.service<NonNullable<SandboxOptions['work']>>('work')
  const chat = ctx.service<NonNullable<SandboxOptions['chat']>>('chat')
  const host = ctx.service<NonNullable<SandboxOptions['host']>>('host')
  const { api, log } = ctx
  if (work) {
    wrapApi(api, 'work.list', async () => {
      try {
        return { works: await work.list() }
      } catch (e) {
        return { works: [], error: e instanceof Error ? e.message : String(e) }
      }
    }, log)
    wrapApi(api, 'work.status', async (args) => {
      const id = asText(args[0]).trim()
      if (!id) return { error: 'work.status needs an id (from work.list(); not the display name)' }
      try {
        return await work.status(id)
      } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) }
      }
    }, log)
    wrapApi(api, 'work.stop', async (args) => {
      const id = asText(args[0]).trim()
      if (!id) return { ok: false, error: 'work.stop needs an id (from work.list(); not the display name)' }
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
      if (!id) return { ok: false, error: 'work.kill needs an id (from work.list(); not the display name)' }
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
      const forceRecycle = a.forceRecycle === true
      const history = asText(a.history).trim()
      if (!id) return { ok: false, error: 'work.send needs an id (from work.list(); not the display name)' }
      if (!text && !refMessageIds.length && !messageId) {
        return {
          ok: false,
          code: 'WORK_SEND_EMPTY',
          error: 'work.send needs text or refMessageIds/messageId; to forward verbatim pass refMessageIds: [messageId]',
        }
      }
      const input: WorkSendInput = {
        id,
        ...(text ? { text } : {}),
        ...(refMessageIds.length ? { refMessageIds } : {}),
        ...(messageId ? { messageId } : {}),
        ...(history ? { history } : {}),
        ...(replyMode ? { replyMode } : {}),
        ...(forceRecycle ? { forceRecycle } : {}),
      }
      try {
        return await work.send(input)
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    }, log)
  }

  if (chat) {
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
      const tags = normalizeMessageTags(a.tags ?? a.tag)
      const suggest = normalizeSuggest(a.suggest)
      const cc = cleanMentions(a.cc)
      const mention = asText(a.mention).trim()
      const silent = a.silent === true
      const final = a.final === true
      const interactive =
        a.interactive !== undefined ? (a.interactive as ChatSendInput['interactive']) : undefined
      // Collaboration mode: accepts only these two literals; any other spelling counts as user_facing (do not drop the message on the user over a typo)
      const replyMode = a.replyMode === 'internal_assist' ? ('internal_assist' as const) : undefined
      if (channel !== 'user' && channel !== 'agent' && channel !== 'work' && channel !== 'group') {
        return { ok: false, error: 'chat.send channel must be user / agent / work / group' }
      }
      if (silent && channel !== 'agent' && channel !== 'group') {
        return { ok: false, error: 'chat.send silent is only supported on agent / group channels (for progress reports)' }
      }
      if (!text && !messageId && !interactive) return { ok: false, error: 'chat.send needs text or messageId' }
      if (channel === 'agent' && !to) return { ok: false, error: 'chat.send to agent channel needs to (target role id)' }
      if (channel === 'work' && !to) return { ok: false, error: 'chat.send to work channel needs to (work session id, not display name)' }
      if (mention && channel !== 'group') return { ok: false, error: 'chat.send mention is only for group channel (single activation target)' }
      if (suggest?.length && channel !== 'user' && channel !== 'group') {
        return { ok: false, error: 'chat.send suggest is only for outward user / group channels' }
      }
      const attachments = cleanAttachments(a.attachments)
      const input: ChatSendInput = {
        channel,
        text,
        ...(title ? { title } : {}),
        ...(tags ? { tags } : {}),
        ...(suggest ? { suggest } : {}),
        ...(to ? { to } : {}),
        ...(cc.length ? { cc } : {}),
        ...(mention ? { mention } : {}),
        ...(messageId ? { messageId } : {}),
        ...(deliveryFrom ? { deliveryFrom } : {}),
        ...(attachments ? { attachments } : {}),
        ...(interactive ? { interactive } : {}),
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

  if (host) {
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
      if (!text) return { ok: false, code: 'WORK_SEND_EMPTY' as const, error: 'host.send needs text (the full delivery)' }
      // handoff must carry the minimal facts: which capability is missing. This is semantics, not format fussiness — the role relies on it to decide what to supplement
      if (kind === 'handoff' && !handoff) {
        return {
          ok: false,
          code: 'WORK_SEND_EMPTY' as const,
          error: 'kind: "handoff" must carry handoff.missingCapability (which capability is missing) + text explaining the current state.',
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
          ...(a.extra && typeof a.extra === 'object' ? { extra: a.extra as HostSendInput['extra'] } : {}),
        })
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    }, log)
  }
}

/** Compatibility wrapper for existing callers/tests. */
export function installRoleWork(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  installRoleWorkModule(legacyApiModuleContext(api, opts, log))
}

/**
 * role-work 三组 api 的装配：role 的 work.* / chat.*，work 的 host.*。
 * 具体实现由宿主注入（learn/ops/work、learn/ops/chat、learn/ops/host）；
 * 这一层只做参数清洗与把错误收成普通回执，避免把栈甩给模型。
 */
import { asRecord, asText } from '../refs'
import { wrapApi } from '../wrap'
import type { SandboxCall, SandboxOptions } from '../types'
import type { ChatAttachmentInput, ChatSendInput, WorkSendInput } from '../../roleWork/types'
import { normalizeMessageTitle } from '../../roleWork/messageTitle'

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
    // 模型经常直接给字符串数组：["https://…/a.jpg"]。旧逻辑只认对象，整条附件被静默丢掉。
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
      const workflowRaw = asRecord(a.workflow)
      const workflowId = asText(workflowRaw.id).trim()
      const workflowParams: Record<string, string | number> = {}
      for (const [key, value] of Object.entries(asRecord(workflowRaw.params))) {
        if (typeof value === 'string' || typeof value === 'number') workflowParams[key] = value
      }
      const workflow = workflowId ? { id: workflowId, ...(Object.keys(workflowParams).length ? { params: workflowParams } : {}) } : undefined
      if (!id) return { ok: false, error: 'work.send 需要 id（用 work.list() 取，不要用显示名）' }
      // workflow 本身就是任务声明：允许不带 text / messageId，由 work 自动建 task
      if (!text && !messageId && !workflow) return { ok: false, error: 'work.send 需要 text、messageId 或 workflow' }
      const input: WorkSendInput = {
        id,
        ...(text ? { text } : {}),
        ...(messageId ? { messageId } : {}),
        ...(workflow ? { workflow } : {}),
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
      // 群聊 @ 的分隔符就是名字后的空格：末尾的这一个空格不能被 trim 掉。
      const text = trimmedText && /[ \u3000]$/.test(rawText) ? trimmedText + ' ' : trimmedText
      const to = asText(a.to).trim()
      const messageId = asText(a.messageId).trim()
      const deliveryFrom = asText(a.deliveryFrom).trim()
      const title = normalizeMessageTitle(a.title)
      const cc = cleanMentions(a.cc)
      const mention = asText(a.mention).trim()
      const silent = a.silent === true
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
      const attachments = cleanAttachments(a.attachments)
      const input: ChatSendInput = {
        channel,
        text,
        ...(title ? { title } : {}),
        ...(to ? { to } : {}),
        ...(cc.length ? { cc } : {}),
        ...(mention ? { mention } : {}),
        ...(messageId ? { messageId } : {}),
        ...(deliveryFrom ? { deliveryFrom } : {}),
        ...(attachments ? { attachments } : {}),
        ...(silent ? { silent: true } : {}),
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
      if (!text) return { ok: false, error: 'host.send 需要 text（交付全文）' }
      try {
        return await host.send({ text, ...(messageId ? { messageId } : {}), ...(delivery ? { delivery } : {}) })
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    }, log)
  }
}

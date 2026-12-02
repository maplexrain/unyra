/**
 * work 入站正文的**协议渲染**：把 role 的话与用户原话分成两个不可混淆的区块。
 *
 * 为什么要两个区块（2026-12-02 执行书 1.2）：
 * 从前 role 派单时要把用户原话在自己的话里复述一遍，于是 work 收到的是「经过 role
 * 翻译的需求」——role 顺手加上自己的偏好、删掉自己觉得不重要的条件，用户意图在
 * 第一跳就被改写。现在协议把两件事拆开：
 * - `<referenced_user_messages>`：用户原话 + 附件，**原文照搬**，role 改不了；
 * - `<from_role>`：role 自己的补充（为什么派、要什么形态、边界在哪）。
 *
 * 纯函数，不碰 store：正文只由这里拼，manager 与测试共用同一份渲染。
 */
import type { ConversationMessage } from '../types'

/** work.send 一次最多原样带几条用户消息：多了反而让任务焦点散掉 */
export const MAX_REFERENCED_MESSAGES = 4

export const REFERENCED_OPEN = '<referenced_user_messages>'
export const REFERENCED_CLOSE = '</referenced_user_messages>'
export const FROM_ROLE_OPEN = '<from_role>'
export const FROM_ROLE_CLOSE = '</from_role>'

/** 模型侧回执里能直接抄的原文上限：超长原话截断并显式标注，避免伪造「完整引用」 */
const MAX_QUOTED_CHARS = 3000

/** 一条消息的纯文本（parts 里的 text 拼起来；工具/思考不进来） */
export function plainTextOfMessage(message: ConversationMessage): string {
  return message.parts
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('')
    .trim()
}

/**
 * 归一化 `refMessageIds`：去空、去重、截断到 4 条。
 * `messageId`（单条旧口径）作为第一条并入，保证老提示词与老调用不失效。
 */
export function normalizeRefMessageIds(input: { refMessageIds?: unknown; messageId?: unknown }): string[] {
  const raw: string[] = []
  if (Array.isArray(input.refMessageIds)) {
    for (const item of input.refMessageIds) {
      if (typeof item === 'string' && item.trim()) raw.push(item.trim())
    }
  } else if (typeof input.refMessageIds === 'string' && input.refMessageIds.trim()) {
    // 模型常把单个 id 写成字符串；宽容收下，不因形态问题丢原话
    raw.push(input.refMessageIds.trim())
  }
  if (typeof input.messageId === 'string' && input.messageId.trim()) raw.unshift(input.messageId.trim())
  const uniq = raw.filter((id, index) => raw.indexOf(id) === index)
  return uniq.slice(0, MAX_REFERENCED_MESSAGES)
}

/** 附件在引用块里的摘要：只写「有没有、叫什么」，字节留在 role 会话里 */
function attachmentsNoteOf(message: ConversationMessage): string {
  const images = message.images?.length ?? 0
  const files = message.files?.length ?? 0
  if (!images && !files) return ''
  const parts: string[] = []
  if (images) parts.push(`图片 ${images} 张`)
  if (files) parts.push(`文件 ${files} 个：${(message.files ?? []).map((f) => f.name || f.path).join('、')}`)
  return parts.join('；')
}

/**
 * 渲染 `<referenced_user_messages>`：每条一段，带消息 id 与来源时间。
 *
 * 为什么不写成「用户说：……」一句话：work 需要能按 id 回指（
 * 「用户第二条消息里的第三节」），所以 id 必须出现在引用块里。
 */
export function renderReferencedUserMessages(messages: readonly ConversationMessage[]): string {
  if (!messages.length) return ''
  const blocks = messages.map((message, index) => {
    const raw = plainTextOfMessage(message)
    const clipped = raw.length > MAX_QUOTED_CHARS ? raw.slice(0, MAX_QUOTED_CHARS) + '\n…（原话过长，此处截断）' : raw
    const note = attachmentsNoteOf(message)
    const head = `[${index + 1}] id:${message.id}`
    return [head, clipped || '（这条消息没有文字，只有附件）', note ? '附件：' + note : ''].filter(Boolean).join('\n')
  })
  return REFERENCED_OPEN + '\n用户原话（未经改写，按消息 id 排列）：\n\n' + blocks.join('\n\n') + '\n' + REFERENCED_CLOSE
}

/** 渲染 `<from_role>`：role 自己的补充；没有补充时整块不出现，避免空壳 */
export function renderFromRole(text: string, roleName: string): string {
  const body = text.trim()
  if (!body) return ''
  return FROM_ROLE_OPEN + '\n来自 ' + (roleName || 'role') + ' 的派单说明（补充语境，不覆盖上面的用户原话）：\n\n' + body + '\n' + FROM_ROLE_CLOSE
}

/**
 * 拼一条 work 入站正文。
 *
 * 顺序固定为「用户原话 → role 补充 → 工作流/任务摘要」：
 * 原话在最前面，work 的第一眼就是用户真说了什么；role 的补充只解释语境。
 */
export function buildWorkInboundBody(input: {
  /** role 自己写的话（可为空：纯转发原话也是合法派单） */
  roleText?: string
  roleName: string
  referenced?: readonly ConversationMessage[]
  /** 工作流任务的摘要（有工作流时才有） */
  taskNote?: string
}): string {
  return [
    renderReferencedUserMessages(input.referenced ?? []),
    renderFromRole(input.roleText ?? '', input.roleName),
    input.taskNote ?? '',
  ]
    .filter(Boolean)
    .join('\n\n')
}

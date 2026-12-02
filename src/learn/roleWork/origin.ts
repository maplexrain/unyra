/**
 * 本轮 loop 的**来源通道**（originContext）：role 该往哪条通道回话，由 Runtime 绑定。
 *
 * 从前 `chat.send` 靠「最近一条入站不是 work 的消息」猜该回哪条通道 —— 用户在群里派活、
 * 中途有人在私聊说一句，交付回来就被拦成「必须走 group 通道」。通道是**派单时的事实**，
 * 不是收包时再推断的概率：work 回包信封里带着 `originContext`，它比任何入站顺序都权威。
 *
 * 判据（从新到旧扫通道流水）：
 * 1. 遇到 work 入站且带 `originContext` → 直接用它（这是当前这一轮的派单来源）；
 * 2. 遇到 agent 入站且 `replyMode = internal_assist` → 内部协作 RPC，只能回委派方；
 * 3. 遇到任何其它外部入站（user / group / agent）→ 它就是来源；
 * 4. 一条外部入站都没有 → 没有来源（不拦）。
 */
import type { ChannelMessage, ChannelKind, ReplyMode } from '../../agent/types'

export interface ActiveOrigin {
  /** 这一轮是从哪条通道来的 */
  channel: ChannelKind
  /** 给用户看还是只回委派方 */
  replyMode: ReplyMode
  /** agent 通道的来源 role（internal_assist 时回它） */
  delegatorRoleId?: string
  /** 来源信封 id（群聊就是你看到的那个 id，可以原样用于 threadId 推断） */
  originMessageId?: string
}

export function activeOriginOf(channels: ChannelMessage[] | undefined): ActiveOrigin | null {
  for (const message of [...(channels ?? [])].reverse()) {
    if (message.direction !== 'in') continue
    if (message.kind === 'work') {
      // work 回包：它自己记得是替谁办的，直接采信，不再往下猜
      if (message.originContext) {
        return {
          channel: message.originContext.channel,
          replyMode: message.originContext.replyMode,
          ...(message.originContext.delegatorRoleId ? { delegatorRoleId: message.originContext.delegatorRoleId } : {}),
          ...(message.originContext.originMessageId ? { originMessageId: message.originContext.originMessageId } : {}),
        }
      }
      // 老数据没有 originContext：work 不是外部来源，继续往前找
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

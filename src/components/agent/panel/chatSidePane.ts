/**
 * 聊天副栏的纯状态约定：目标、通道键、宽度边界。
 *
 * 副栏不是页签：一个通道同一时刻只记一个 target，开新内容直接覆盖旧的。
 * 这里只做纯函数，React 布局与内容渲染分别在 ChatSplitPane / ChatSideContent。
 */
import type { ChipPayload } from '../../../lib/chipSyntax'
import type { AgentTeamMode } from '../../learn/agent-team/conversationList'

/** 副栏默认占聊天工作区的比例 */
export const CHAT_SIDE_DEFAULT_PCT = 50
/** 副栏最小比例：再窄就放不下正文页边距 */
export const CHAT_SIDE_MIN_PCT = 20
/** 副栏最大比例：左侧聊天列表至少保留 20% */
export const CHAT_SIDE_MAX_PCT = 80
/** 退场动画 200ms，多留 20ms 再真正删 target，避免最后一帧被提前卸载 */
export const CHAT_SIDE_EXIT_MS = 220

/** 交付项点开后的副栏目标 */
export interface ChatSideDeliveryTarget {
  kind: 'delivery'
  payload: ChipPayload
}

/** 单 Agent 设置页的副栏目标 */
export interface ChatSideSettingsTarget {
  kind: 'agentSettings'
  agentId: AgentTeamMode
}

export type ChatSideTarget = ChatSideDeliveryTarget | ChatSideSettingsTarget

/**
 * 宽度按百分比收口。拖拽时传进来的是浮点数，渲染时取一位小数，
 * 免得上限/下限附近出现 19.999999 这类值。
 */
export function clampChatSidePct(pct: number): number {
  if (!Number.isFinite(pct)) return CHAT_SIDE_DEFAULT_PCT
  const clamped = Math.min(CHAT_SIDE_MAX_PCT, Math.max(CHAT_SIDE_MIN_PCT, pct))
  return Math.round(clamped * 10) / 10
}

/**
 * 通道键：副栏内容跟着聊天通道走。
 * - 群聊按目标隔离（同一目标一个群）
 * - 自由聊天按会话隔离
 * - role 私聊按会话 id 隔离；还没落会话时退回声部
 */
export function chatSideChannelKey(input: {
  groupOpen: boolean
  goalId: string | null
  mode: string
  conversationId: string | null
}): string {
  if (input.groupOpen) return 'group:' + (input.goalId ?? '')
  if (input.conversationId) return 'conv:' + input.conversationId
  return 'voice:' + input.mode
}

/** 同一 target 的身份键：用来让内容组件在换页时重挂，不做保活缓存 */
export function chatSideTargetKey(target: ChatSideTarget | null): string {
  if (!target) return ''
  if (target.kind === 'agentSettings') return 'agentSettings:' + target.agentId
  const p = target.payload
  return [
    'delivery',
    p.type,
    p.nodeId ?? '',
    p.path ?? '',
    p.name ?? '',
    p.examId ?? '',
    p.attemptId ?? '',
    p.url ?? '',
  ].join(':')
}

/** 覆盖式写入：一个通道只留最新一份 target */
export function putChatSideTarget(
  map: Readonly<Record<string, ChatSideTarget>>,
  channelKey: string,
  target: ChatSideTarget,
): Record<string, ChatSideTarget> {
  return { ...map, [channelKey]: target }
}

/** 关闭某个通道的副栏：删掉该键，不影响其它通道已经打开的内容 */
export function dropChatSideTarget(
  map: Readonly<Record<string, ChatSideTarget>>,
  channelKey: string,
): Record<string, ChatSideTarget> {
  if (!map[channelKey]) return map as Record<string, ChatSideTarget>
  const next = { ...map }
  delete next[channelKey]
  return next
}

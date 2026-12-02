/**
 * 通道强关联的活台账：「本轮 agent loop 从哪条通道启动」。
 *
 * 规则（与产品的说法对齐）：**从哪启动就关联哪**。role 的每一轮 loop 开始时，
 * 宿主把入站信封（ChannelStamp）折算成 ChannelLink 写在这里；工作区里由程序
 * 自动发出/更新的通道消息（例如浏览器窗口气泡）与 work 状态面板都只认这条关联。
 *
 * 生命周期：**本轮 loop 开始 → 下一轮 loop 开始之前**。所以这里只在起点覆盖、
 * 不做「loop 结束即清除」：一轮收口后到下一轮开始前，程序仍要能按同一条关联
 * 补发消息（比如 work 还在跑、浏览器还在动）。下一轮从别的通道进来时会被换掉。
 *
 * 只存内存：关联不是持久属性，重启后第一轮 loop 会重新写。work 在创建时
 * 拷一份快照进 WorkSession（见 agent/work/manager），它比这张活台账活得久。
 */
import type { ChannelLink, ChannelStamp } from '../../agent/types'

const links = new Map<string, ChannelLink>()

/** 入站信封 → 关联。没有信封（用户点按钮直接开的一轮）按私聊通道算 */
export function linkOfStamp(stamp: ChannelStamp | undefined, now = Date.now()): ChannelLink {
  if (!stamp) return { channel: 'user', since: now }
  return {
    channel: stamp.channel,
    ...(stamp.goalId ? { goalId: stamp.goalId } : {}),
    ...(stamp.threadId ? { threadId: stamp.threadId } : {}),
    ...(stamp.threadRootId ? { threadRootId: stamp.threadRootId } : {}),
    since: now,
  }
}

/** loop 开始时写入（覆盖上一轮） */
export function setConversationLink(conversationId: string, link: ChannelLink): void {
  if (!conversationId) return
  links.set(conversationId, link)
}

export function conversationLink(conversationId: string): ChannelLink | undefined {
  return links.get(conversationId)
}

/** 会话被删 / 测试收尾时摘掉 */
export function clearConversationLink(conversationId: string): void {
  links.delete(conversationId)
}

/**
 * 面板/气泡该不该出现在这条通道：
 * - 关联按通道类别比（user 私聊 / group 群聊 / agent / work）；
 * - 两边都有目标时再比目标（群聊按目标分开）；
 * - 两边都有评论串时再比评论串（在这一串里起的任务只回这一串）。
 *
 * 老数据没有 link：一律按「哪都能显示」处理，避免升级后历史 work 面板集体消失。
 */
export function linkMatchesChannel(
  link: ChannelLink | undefined,
  view: (Pick<ChannelLink, 'channel'> & Partial<Omit<ChannelLink, 'channel'>>) | undefined,
): boolean {
  if (!link) return true
  if (!view) return true
  if (link.channel !== view.channel) return false
  if (link.goalId && view.goalId && link.goalId !== view.goalId) return false
  if (link.threadId && view.threadId && link.threadId !== view.threadId) return false
  return true
}

/**
 * role 面板口径：这条 work 该不该出现在「它所属的那一页」（思维消息列表 + 右侧 work 状态面板）。
 *
 * 与 linkMatchesChannel 只差一件事：**不比通道类别**。这不是放松纪律，而是原判据在这
 * 一页上会把整片 work 藏掉——
 *
 * - work 的 link 是它**创建那一轮**的入站快照（见 agent/work/manager 的 `link()`）；
 * - 而一位 role 的同一段会话会被私聊输入、群聊 @、work 回包轮番唤醒。新架构下派活几乎
 *   都发生在群聊那一轮（用户 @ 它、它再 `api.work.send`），快照落成 `channel: 'group'`；
 * - 面板却一律按 `{ channel: 'user' }` 比，于是「群聊里派出去的 work」在角色这一页上
 *   集体消失：思维时间线没有 work 行，右侧状态面板也空——而这两处正是用户唯一能看到、
 *   打开与停止 work 的入口。
 *
 * 所以这一页只按**目标归属**：同一个目标的 work 都归这一页；跨目标的不显示。
 * 真正的「消息该回哪条通道」由 channel 判据担当（群聊气泡、评论串），与这里无关。
 */
export function linkInRolePanel(link: ChannelLink | undefined, goalId: string | null | undefined): boolean {
  if (!link) return true
  if (!goalId) return true
  if (link.goalId && link.goalId !== goalId) return false
  return true
}

/**
 * 「把一份东西**开进副栏**」这一段动作，两处入口共用：
 *
 * - 聊天里的交付项（AgentSlot 的 openDelivery，见 agent/DeliveryBlock）；
 * - 副栏正文里点开的引用（关系、超级链接等，GroupBody 的正文分支）。
 *
 * 为什么不是「先开页签、再把副栏拉开」这么直白：`openTab` 只有「开 + 激活」一条路，
 * 而副栏依附在智能体页上——激活一挪走，聊天页就被顶掉、副栏也该收。所以这里反过来做：
 * 照常开页签（它会激活），随后把**全局激活还原回聊天页**，再把新页签交给**副栏自己的
 * 激活**（openAgentPane 的 tabId）。两步都写 store，同一个事件里连续两次 set，
 * React 只渲染一次，中间那一帧看不到。
 *
 * 例外照原样直通、不还原：
 * - 开出来的落在**别的格子**（焦点都走了）：那是「在那边开成页签」，副栏不该抢；
 * - 开出来的是设置 / 智能体 / 知识库这类**应用页**：它们是全局页面，本来就该把副栏顶掉（切走即关）。
 */
import { activateIn, groupOf } from '../../../learn/groups'
import type { LearnStore } from '../../../learn/types'
import { openAgentPane } from './agentPane'

export interface SidePaneIO {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
}

export function openIntoSidePane(
  io: SidePaneIO,
  args: {
    /** 副栏所在的格子 */
    groupId: string
    /** 这一格里的聊天页（副栏依附的就是它） */
    chatTabId: string
    /** 真正执行「打开」的那一步（openTab / openChipRef 都行） */
    open: () => void
  },
): void {
  const { groupId, chatTabId, open } = args
  /*
   * 打开前的「全局上下文」先记下来：`open` 若是**别目标**的文档，openTab 会
   * `retargetNode` —— 把 activeGoalId / activeNodeId / activeConversationId / agent 页签
   * 一起挪到那份文档的目标上。副栏这条路的语义是「正文在副栏、聊天页原地不动」，
   * 所以下面把激活还原回聊天页时，这几样也必须一起还原。
   *
   * 只还原激活、不还原目标，就是那个状态 bug：聊天页是 b 的智能体页（会话按页签绑的
   * b 分桶），activeGoalId 却留在 a 上——智能体页聊 b、资源管理器亮 a（或反之），
   * 同一屏两套「当前目标」；关掉这份文档时也是它把两套状态又各自写了一遍。
   */
  const before = io.getLatest()
  const ctx = {
    activeGoalId: before.activeGoalId,
    activeNodeId: before.activeNodeId,
    activeConversationId: before.activeConversationId,
    agentActiveTab: before.agentActiveTab,
  }
  open()
  const after = io.getLatest()
  if (after.docArea.focus !== groupId) return
  const group = groupOf(after.docArea, groupId)
  if (!group) return
  const opened = group.tabs.find((t) => t.id === group.active)
  if (
    !opened ||
    opened.ref.kind === 'agentTeam' ||
    opened.ref.kind === 'settings' ||
    opened.ref.kind === 'knowledge'
  )
    return
  if (opened.id === chatTabId) return
  io.set({ ...after, ...ctx, docArea: activateIn(after.docArea, groupId, chatTabId) })
  openAgentPane(opened.id)
}

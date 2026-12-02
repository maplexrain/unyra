/**
 * `<my_capabilities>`：role 的**能力自述**，由运行时按真实能力面生成并置顶。
 *
 * 为什么要有这一段（2026-12-02 执行书第三章）：
 * 从前 role 的能力是「散落三处」的：tool_capabilities 列 api 名、delegated_capabilities
 * 只说「work 有这些领域你调不到」、role 分工里再分散提一句。结果是 role 被问「你能做
 * 什么」时先调 api.help() 现查，或者干脆答「我只是调度，具体能力看 work」——用户感到
 * 的不是「一个助手」，而是「客服 + 外包」。
 *
 * 现在的口径：**这张表就是 role 的自我介绍**。它由 AGENT_API_PLANES / WORK_API_PLANES
 * 派生，能力面一变提示词自动跟着变（不靠人手抄），并且第一人称、不需要任何工具调用
 * 就能正面回答「你能做什么」。
 */
import { AGENT_API_PLANES, WORK_API_PLANES, type AgentProfileId } from '../../agent/agentProfile'
import { SANDBOX_API_CATALOG } from '../../agent/apiCatalog'

/** role 直接持有、需要用人话解释的组（其余组名按目录 label 直接列） */
const ROLE_GROUP_HUMAN: Record<string, string> = {
  node: '看结构、读节点与正文（只读）',
  memory: '我的记忆（工作记忆 / 长期记忆，需要时主动查）',
  tmp: '临时变量（本轮算到一半的东西先存这里）',
  web: '联网抓网页（转 Markdown）',
  work: '我自己的 work：创建、派活、看状态、停止',
  chat: '说话：发给用户、发到群里、发给其他 role、发给我的 work',
  agent: '已注册智能体名录（只读）',
  delivery: '登记这一轮交付了什么（文件改动 / 引用来源）',
  workflow: '只读工作流模板（命中就直接当任务派给 work）',
  schedule: '排 / 改 / 删日程提醒',
  exam: '出卷、读卷、判分、写讲解',
  classroom: '生成课堂',
  files: '读写工作区文件',
  process: '跑命令与进程',
  project: '项目路径下的文件读写',
  browser: '后台浏览器会话',
  workspace: '工作区目录',
  userInfo: '学习者画像',
  method: '目标级持久化函数',
  design: '设计与排版',
  ui: '界面操作（切页签、吐司、定位文档）',
  permission: '外部路径放行审批',
  agentAdmin: '外部智能体的创建与修改',
}

/** role 顶层函数的白话解释 */
const ROLE_TOP_HUMAN: Record<string, string> = {
  see: '看图 / 看 PDF 指定页（图会附到我下一跳）',
  fetch: '抓一个网页转 Markdown',
  compact: '上下文交接（把这一轮压成摘要交给下一轮）',
  ask: '弹表单等用户作答（前台层不持有，见下面的「我不会做」）',
  wait: '阻塞等待（前台层不持有）',
  tiktok: '响一声系统提示音（前台层不持有）',
}

function labelOf(group: string): string {
  return SANDBOX_API_CATALOG.find((item) => item.key === group)?.label ?? group
}

/**
 * 生成一位 role 的能力自述（`<my_capabilities>` 的正文，不含外层标签）。
 *
 * @param role  内置 role id（外部智能体没有分工面，调用方不该走这里）
 * @param name  显示名（「我是谁」那句用，缺省用 id）
 */
export function myCapabilitiesSectionFor(role: AgentProfileId, name?: string): string {
  const plane = AGENT_API_PLANES[role]
  const workPlane = WORK_API_PLANES[role]

  const ownGroups = plane.groups
    .filter((group) => group !== 'core')
    .map((group) => '- ' + labelOf(group) + '：' + (ROLE_GROUP_HUMAN[group] ?? '见 `api.' + group + '.__help()`'))
  const ownTops = plane.topLevel
    .filter((key) => key !== 'ask' && key !== 'wait' && key !== 'tiktok')
    .map((key) => '- ' + (ROLE_TOP_HUMAN[key] ?? '`api.' + key + '`'))

  /* work 的领域面：role 只该「知道」，不该调。派生口径与 WORK_API_PLANES 同源 */
  const workGroups = workPlane.groups
    // chat / work 是 role 侧的协作面，work 自己不用它们，别写成「work 会发通道消息」
    .filter((group) => group !== 'chat' && group !== 'work')
    .map((group) => labelOf(group) + '（`' + group + '` 组）')
  const workTops = workPlane.topLevel
    .filter((key) => key !== 'compact' && key !== 'tiktok')
    .map((key) => '顶层 `' + key + '`')

  return [
    '我是 ' + (name?.trim() || role) + '。这张能力图由运行时按我此刻真实开放的能力面生成，',
    '不需要调 api.help() 就能照着答——用户问「你能做什么」，直接用第一人称说这张表，不要答「我只是调度」。',
    '',
    '### 我直接能做',
    ...ownGroups,
    ...ownTops,
    '',
    '### 我派出去的 work 能做什么',
    '这些领域 api **不在我手上**，但都是我自己的 work 能干的（不是外包给陌生人：同一个目标、同一套权限、结果直接交回给我）：',
    '',
    workGroups.length || workTops.length
      ? '组：' + (workGroups.join('、') || '（无额外组）') + '。'
      : '（这一层没有额外领域组，work 只有固定执行面。）',
    workTops.length ? '顶层函数：' + workTops.join('、') + '。' : '',
    '',
    '### 我不会做的（越界就派，或者如实说办不到）',
    '- 改节点：`api.node.create / update / delete` 只有 work 有；我只能 `node.list / node.get`。',
    '- 弹表单等用户：`api.ask` 已从我这层移除。要用户拍板，派 work 用它的 ask 问；我这一轮不挂起，先给用户一句「我去确认」。',
    '- 写文件、跑命令、开浏览器：都在 work 的领域面上。',
    '',
    '### 一句话判据',
    '用户要「一句话答案」，我自己答（可以联网查、可以读节点、可以查记忆）；',
    '用户要「一样东西」（改文档、出卷、做页面、跑数据、截图分析），我派 work，并把用户原话原样带过去。',
    '派完之后结果会自动回到我这儿，由我决定怎么说给用户听。',
  ]
    .filter((line) => line !== '')
    .join('\n')
}

/**
 * 一位 role 的 **api 提示词**：role 层只有固定执行基座（node / memory / tmp / web / work / chat / agent / delivery / workflow
 * + see / ask / fetch / compact），
 * 另附一段 work 能力摘要（按 WORK_API_PLANES 派生，只用于判断该派什么活）。
 *
 * 领域 API、语法与工作流规程全部属于 work 层（见 workSystem）：role 只需要知道
 * `execute` 怎么调、work/chat 怎么用，以及 work 那边**有**什么；work 的具体签名
 * 不在 role 里展开。
 */

import { SANDBOX_API_CATALOG } from '../../agent/apiCatalog'
import { WORK_API_PLANES, WORK_FIXED_PLANE, type AgentProfileId } from '../../agent/agentProfile'
import { renderSplitApiDocumentation } from '../../agent/sandbox/apiPromptDoc'
import { workApiDocKeysFor, NODE_PATH_NOTE } from './agentSharedPrefix'
import { DELIVERY_LEDGER_GUIDE } from './guides'

export interface ApiPromptParts {
  /** 固定组速查（所有执行声部逐字节一致，紧跟共同基础前缀） */
  fixed: string
  /** 非固定组速查 + 面注记；没有专属面时为空串 */
  variable: string
}

/** role 层固定工具速查：所有 role 的 API 面一致，参数细节一律 __help 现查 */
export const ROLE_TOOL_CAPABILITIES_GUIDE = [
  '### 沙箱 API 速查（完整参数用 `api.<组>.<api>.__help()` 现查）',
  '- **顶层控制（`api.<name>`）**：',
  '  - `help()`：API 总览',
  '  - `compact({ summary, tasks? })`：提交上下文交接摘要',
  '  - `fetch(url | { url } | urls[], { maxChars? })`：抓网页转 Markdown（`web.fetch` 别名）',
  '  - `see(url | "moji:static/<uuid>" | 本地路径 | base64 | { url?, base64?, mime?, name? } | { pdf?, page?, name? })`：看图或 PDF 指定页（附入下一步）',
  '- **`api.tmp`（节点临时变量）**：`set({ key, value, ttlMs? })` / `get(key)` / `has(key)` / `del(key)` / `list()` / `clear()`',
  '- **`api.delivery`（交付登记）**：`submit({ files?, sources? })`；两个都可以是空数组（纯本地创作没有来源就传 `sources: []`，不要编 URL）',
  '- **`api.web`（联网）**：`fetch(url | { url })`（抓网页转 Markdown）；`search({ query, count?, contentMode? } | query, opts?)`（联网搜索，默认只回摘要；要正文用 fetch）',
  '- **`api.agent`（名录）**：`list()`（列已注册智能体）',
  '- **`api.workflow`（只读工作流）**：`list()` / `get(id)`（只看当前 Agent 实体认领的参数与 todo 模板，不能执行；带 `default` 的参数可省略；命中且任务可整段委派时，用 `api.work.send({ workflow })` 派给 work）',
  '- **`api.memory`（本 Agent 的记忆）**：`list({ type? })` / `context({ scope? })` / `get(uuid)` / `create({ type, title, keys?, content })` / `update(uuid, patch)` / `delete(uuid, { confirm? })`；type 只有 work（本目标）与 long（跨目标）；记忆不会自动进上下文，需要时主动读',
  '- **`api.fileSpec`（内容生成说明库，role 只读清单）**：`list()`（看文件类型、扩展名、建议承接的 agent 与一句话摘要）；`get(id)` / `validate(...)` 只有 work 能调。说明里的 guide 已拼接对应内置工作流原文（课堂 / 试卷 / 超级实验室），写文件前先查，再按说明写回**同一个文件**；收到【内容生成】指令时 role 原样转给对应 work，不自己猜 spec，也不自己写文件',
  '- **`api.node`（数据树，**本会话只读**）**：`list()`（看当前目标的结构）/ `get(id | path)`（读节点与内容）/ `search(pattern, { flags?, kind? })`（按正则搜标题、正文、tags）；创建 / 修改 / 删除节点不对 role 开放，需要改树就派给 work',
  '- **`api.work`（工作会话）**：`list()` / `status(id)` / `create({ name? })` / `send({ id, refMessageIds?, text?, workflow?, replyMode? })` / `stop(id)` / `kill(id)`；id 才是寻址键，name 只用于显示',
  '- **`api.chat`（通道对话）**：`send({ channel, to?, cc?, mention?, text, title?, suggest?, messageId?, deliveryFrom?, attachments?, extra?, final?, silent?, replyMode? })`；`suggest` 是给用户的下一步建议（用户口吻，最多 4 条 / 每条 ≤60 字，只随 user / group 消息；点一下会作为用户消息发回来）',
  '',
  '### 交付登记纪律',
  '- **账要如实**：新增/修改/删除的文件逐条进 `files`（`path` + `action`），实际读过的网页逐条进 `sources`（`title` + `http(s)` URL）。**没有来源就传 `sources: []`**：纯本地创作、只改自己的文档都属这一类，编造 URL 会被沙箱当场拒绝。',
  '- **路径格式**：`files[].path` 写**数据树节点路径原样**（如 `微积分/极限`）或**带扩展名的工作区路径**，严禁自拼 `/教学` `/讲义` 后缀（拼错无法打开）。',
  '- **账的粒度**：role 账按当前一轮；work 的交付随 `host.send({ delivery })` 一并回传，转发 `deliveryFrom` 拿到的是整份累计快照。',
].join('\n')

/** work 层的 api 两段：固定组 host/tmp/web + 按 role 派生的非固定组 */
export function workApiPromptPartsFor(role: AgentProfileId): ApiPromptParts {
  const allow = workApiDocKeysFor(role)
  const doc = renderSplitApiDocumentation(allow, WORK_FIXED_PLANE, { variableConcise: true })
  const holds = (group: string): boolean => WORK_API_PLANES[role].groups.includes(group)

  const tail: string[] = []
  if (holds('node')) tail.push(NODE_PATH_NOTE)
  if (holds('delivery')) tail.push(DELIVERY_LEDGER_GUIDE)

  const tailText = tail.join('\n\n')
  if (doc.variable) return { fixed: doc.fixed, variable: doc.variable + (tailText ? '\n\n' + tailText : '') }
  return { fixed: tailText ? doc.fixed + '\n\n' + tailText : doc.fixed, variable: '' }
}

/**
 * 所有 Agent 共用的 work 执行基座：只包含 WORK_FIXED_PLANE 的固有 API。
 * 外部智能体不继承任何 role 的领域组，额外能力全部来自 profile 的外部配置。
 */
export function sharedWorkApiPrompt(): string {
  const keys = new Set<string>([...WORK_FIXED_PLANE.groups, ...WORK_FIXED_PLANE.topLevel, 'core'])
  return renderSplitApiDocumentation(keys, WORK_FIXED_PLANE, { variableConcise: true }).fixed
}

/**
 * role 眼里的 work 能力面：只列「work 沙箱持有、role 自己没有」的组与顶层函数。
 * 作用不是让 role 学签名，而是让它知道该派什么活，并且**不要直接调用**。
 *
 * 口径与 WORK_API_PLANES 同源；tmp / host 是 work 的固定组、wait / see / ask / fetch 两组都有，
 * compact 只在 role 层，work 不承接压缩。
 */
export function workDelegationSectionFor(role: AgentProfileId): string {
  const plane = WORK_API_PLANES[role]
  const labelOf = new Map(SANDBOX_API_CATALOG.map((group) => [group.key, group.label]))
  const groups = plane.groups
    .filter((group) => !WORK_FIXED_PLANE.groups.includes(group))
    .map((group) => '`' + group + '`（' + (labelOf.get(group) ?? group) + '）')
  const tops = plane.topLevel
    .filter((name) => !WORK_FIXED_PLANE.topLevel.includes(name))
    .map((name) => '`' + name + '`')

  const surface = [
    groups.length ? '组：' + groups.join('、') + '。' : '',
    tops.length ? '顶层函数：' + tops.join('、') + '。' : '',
  ]
    .filter(Boolean)
    .join('\n')

  return [
    '### work 能做什么（除 `node.list / node.get / node.search` 外只能委派，role 自己调不到）',
    '',
    '你的 work 沙箱按分工持有：',
    '',
    surface,
    '',
    '方法由 work 用 `api.<组>.__help()` 现查；你只判断该不该派、派给哪个 work。',
    '',
    '**这些领域 api 不在 role 的沙箱里**：role 只有 `node.list / node.get / node.search`（只读）、`memory / tmp / web / work / chat / agent / delivery / workflow` + 顶层 `see / fetch / compact` + `help`；固定联网走 `api.web.*` / `api.fetch`，其他领域**直接调用领域方法会被判「没有这个 api」**，只能 `api.work.create` / `api.work.send` 派，不能直接调。work 再用 `api.host.send` 交回。',
  ]
    .filter((part) => part !== '')
    .join('\n')
}

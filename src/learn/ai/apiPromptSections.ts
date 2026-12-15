/**
 * The **api prompt** for a role: the role layer only has the fixed execution base
 * (node / memory / tmp / web / work / chat / agent / delivery / workflow + see / ask / fetch /
 * compact), plus a work capability summary (derived from WORK_API_PLANES, used only to judge
 * what work to dispatch).
 *
 * Domain APIs, syntax, and workflow rules all belong to the work layer (see workSystem): a role
 * only needs to know how to call `execute`, how to use work/chat, and what work **has**; the
 * concrete work signatures are not expanded in the role.
 */

import { SANDBOX_API_CATALOG } from '../../agent/apiCatalog'
import { WORK_API_PLANES, WORK_FIXED_PLANE, type AgentProfileId } from '../../agent/agentProfile'
import { renderSplitApiDocumentation } from '../../agent/sandbox/apiPromptDoc'
import { workApiDocKeysFor, NODE_PATH_NOTE } from './agentSharedPrefix'
import { DELIVERY_LEDGER_GUIDE } from './guides'

export interface ApiPromptParts {
  /** Fixed-plane quick reference (byte-identical across all execution voices, right after the shared base prefix) */
  fixed: string
  /** Non-fixed-plane quick reference + face annotation; empty string when no dedicated face */
  variable: string
}

/** Role-layer fixed tool quick reference: every role shares the same API face; parameter details are looked up on demand via __help */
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

/** Two work-layer api parts: fixed host/tmp/web + per-role derived non-fixed planes */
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
 * Work execution base shared by all Agents: only the built-in API of WORK_FIXED_PLANE.
 * External agents do not inherit any role's domain planes; extra capabilities all come from the
 * profile's external config.
 */
export function sharedWorkApiPrompt(): string {
  const keys = new Set<string>([...WORK_FIXED_PLANE.groups, ...WORK_FIXED_PLANE.topLevel, 'core'])
  return renderSplitApiDocumentation(keys, WORK_FIXED_PLANE, { variableConcise: true }).fixed
}

/**
 * The work capability face as seen by the role: lists only the planes and top-level functions
 * the work sandbox holds and the role does not. The point is not for the role to learn
 * signatures, but to know what work to dispatch and **not to call directly**.
 *
 * Same source as WORK_API_PLANES; tmp / host are work fixed planes, wait / see / ask / fetch
 * exist in both planes, and compact lives only in the role layer — work does not take compaction.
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

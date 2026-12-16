/**
 * Group message dispatch agent (behind the scenes, no separate UI).
 *
 * When the user posts in the level-1 group chat / comment thread without naming any agent in the
 * body, the host hands the message here for one **narrow one-shot classification**: only judge
 * 'which agent in the group should take it', no task execution, no reply to the user, no entry
 * into the role session. The caller parses the classification result into a
 * `GroupTriageResult`, then routes it through the group channel to the target role and activates
 * it.
 *
 * Why not reuse the ordinary role loop:
 * - It only needs to see 'duty roster + latest 10 group messages + current message'; one
 *   completion fills enough;
 * - It must pin `reasoningEffort: 'none'`, otherwise every non-@ post would think first;
 * - Output is strict JSON data, not chat body, so the system can consume it directly.
 *
 * Prompt order fixed per product spec: duties -> current group members (name / id / duty) ->
 * recent group chat -> output contract.
 */

import { AiRequestError, chatCompleteWith } from '../../ai/client'
import { activeLabel, hasApiKey, loadAiSettings, resolveGlobal } from '../../ai/settings'
import type { AgentProfileId } from '../../agent/agentProfile'
import type { ChannelMessage } from '../../agent/types'

/** Member info visible to the dispatch agent; names come from the user's role renames, duties from the runtime roster. */
export interface GroupTriageAgent {
  id: AgentProfileId
  name: string
  duty: string
}

/** Classification result: the system recognizes only agentId; reason / confidence are for logs and debugging only. */
export interface GroupTriageResult {
  agentId: AgentProfileId
  reason: string
  confidence?: number
}

export interface GroupTriageInput {
  /** The user's current group message (original text, no host-generated metadata) */
  text: string
  /** All agents currently in the group */
  agents: GroupTriageAgent[]
  /** Recent group chat before the current message, at most the last 10 */
  recent: ChannelMessage[]
  signal?: AbortSignal
}

/** Test or host-replaced classifier; null = fall back to the real model call. */
export type GroupTriageRunner = (input: GroupTriageInput) => Promise<GroupTriageResult>

const MAX_RECENT = 10
const MAX_HISTORY_CHARS = 280
const MAX_AGENT_DUTY_CHARS = 80
/** Retry count after classification failure (besides the first call, up to 3 more). */
export const GROUP_TRIAGE_RETRY_LIMIT = 3

/** The classifier outputs only this structure; field names are fixed, the system does not guess a second time. */
export const GROUP_TRIAGE_OUTPUT_SHAPE = '{"agentId":"<成员 id>","reason":"一句话理由","confidence":0.0}'

function clip(text: string, max: number): string {
  const oneLine = text.replace(/\s+/g, ' ').trim()
  return oneLine.length > max ? `${oneLine.slice(0, max)}…` : oneLine
}

/** Compress one group message into one line readable by the dispatch agent; a card with no body keeps only its type. */
function historyLine(message: ChannelMessage): string {
  const who =
    message.from.kind === 'user'
      ? '用户'
      : message.from.kind === 'group'
        ? '群聊'
        : message.from.name?.trim() || message.from.id
  const text = clip(message.text || (message.ask ? '（ask 表单）' : ''), MAX_HISTORY_CHARS)
  const thread = message.threadRootId ? ' [评论串]' : ''
  const stamp = new Date(message.ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  return `- ${stamp}${thread} ${who}: ${text}`
}

/**
 * Build the dispatch agent's system prompt.
 *
 * The duty section is short; the real basis has only three parts: member duties, recent group
 * chat, the user's current message. 'Latest 10' is force-truncated in the function; however much
 * the caller passes, the context cannot blow up.
 */
export function buildGroupTriagePrompt(opts: {
  text: string
  agents: GroupTriageAgent[]
  recent: ChannelMessage[]
}): { system: string; user: string } {
  const agents = opts.agents
    .map((agent) => `- ${agent.name}（id: ${agent.id}）：${clip(agent.duty, MAX_AGENT_DUTY_CHARS)}`)
    .join('\n')
  const recent = opts.recent.slice(-MAX_RECENT)
  const history = recent.length ? recent.map(historyLine).join('\n') : '（暂无更早的群聊记录）'
  const system = [
    '## 职责',
    '',
    '你是群消息调度 agent：只判断用户这条群消息最该由群里的哪一位 agent 接手。',
    '你不执行任务，不回复用户，不调用工具，也不参与群聊；只输出一条结构化结果给系统。',
    '',
    '## 当前群成员',
    '',
    agents || '（当前群里没有可调度的成员）',
    '',
    '## 最近群聊',
    '',
    history,
    '',
    '## 输出',
    '',
    '只输出一个 JSON 对象，不要 Markdown、不要解释、不要思考过程：',
    GROUP_TRIAGE_OUTPUT_SHAPE,
    '',
    '规则：',
    '- agentId 必须是上面列出的成员 id 之一，不能编造。',
    '- 按职责匹配：先看成员职责描述，再看最近群聊上下文；自定义 Agent 也按它自己的职责参与，不要只按内置 role 名硬套。',
    '- 教学 / 答疑 / 大纲 / 联网调研 / 浏览器操作 / 函数图修复 → tutor；多角色协作与任务分派 → dispatcher；出卷 / 判分 → examiner；课堂 / 实验 → designer。',
    '- 结合最近群聊判断当前上下文：如果正在某个任务串里，优先接续该任务的负责人。',
    '- 用户只是闲聊、问身份或没有明确任务时，选最适合接住这句话的成员，不要为了「显得合理」硬派一个领域任务。',
    '- 拿不准时选 tutor（教学主线协调者），不要默认丢给 dispatcher。',
  ].join('\n')

  return { system, user: opts.text.trim() }
}

/** Extract JSON from the model output; tolerant of ```json fences and surrounding filler. */
function extractJsonObject(raw: string): Record<string, unknown> | null {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * Strictly parse the classification result; if agentId is not in the allowed set, return null so
 * the host does not misroute. This is the single entry where 'structured content from the model
 * is parsed into data'; however flowery the model output, it cannot get past here.
 */
export function parseGroupTriageOutput(raw: string, allowedIds: readonly AgentProfileId[]): GroupTriageResult | null {
  const obj = extractJsonObject(raw)
  if (!obj) return null
  const agentId = typeof obj.agentId === 'string' ? obj.agentId.trim() : ''
  if (!allowedIds.includes(agentId as AgentProfileId)) return null
  const reason = typeof obj.reason === 'string' ? clip(obj.reason, 200) : ''
  const confidenceRaw = typeof obj.confidence === 'number' ? obj.confidence : Number.NaN
  const confidence = Number.isFinite(confidenceRaw) ? Math.max(0, Math.min(1, confidenceRaw)) : undefined
  return { agentId: agentId as AgentProfileId, reason, ...(confidence === undefined ? {} : { confidence }) }
}

/**
 * Real classifier: one `chatCompleteWith`, no thinking enabled.
 *
 * Throws `AiRequestError` when there is no API Key / the model output is invalid; the caller
 * (group chat bridge) swallows the failure and does not turn an internal error into a group
 * message. On failure the message stays in the group chat; the user can @ again and resend.
 */
async function runGroupTriageWithModel(input: GroupTriageInput): Promise<GroupTriageResult> {
  const settings = loadAiSettings()
  if (!hasApiKey(settings)) {
    throw new AiRequestError(`尚未配置「${activeLabel(settings)}」的 API Key，群消息调度暂不可用`)
  }
  const { provider, model } = resolveGlobal(settings)
  const { system, user } = buildGroupTriagePrompt(input)
  const raw = await chatCompleteWith(provider, model, {
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    // Classification is a very short task: no thinking, low randomness, low output budget; json lets supporting endpoints return JSON directly.
    reasoningEffort: 'none',
    temperature: 0.1,
    maxTokens: 300,
    json: true,
    signal: input.signal,
    purpose: 'other',
  })
  const allowedIds = input.agents.map((agent) => agent.id)
  const parsed = parseGroupTriageOutput(raw, allowedIds)
  if (!parsed) throw new AiRequestError('群消息调度返回了无效的 JSON 结构')
  return parsed
}

let triageRunner: GroupTriageRunner = runGroupTriageWithModel

/** Host / test-replaced classifier; pass null to restore the real model. */
export function setGroupTriageRunner(next: GroupTriageRunner | null): void {
  triageRunner = next ?? runGroupTriageWithModel
}

/** Call the current classifier. */
export function triageGroupMessage(input: GroupTriageInput): Promise<GroupTriageResult> {
  return triageRunner(input)
}

/**
 * Classification entry with retry.
 *
 * A classification failure is not a business result (not 'nobody took the user's message'), but
 * a technical failure of model / network / JSON parsing. The host gives three retries; after
 * all three fail it throws the last error, and the group chat bridge pops a dialog for the user
 * to pick the handler explicitly, never fabricating an agent reply.
 */
export async function triageGroupMessageWithRetry(
  input: GroupTriageInput,
  retries = GROUP_TRIAGE_RETRY_LIMIT,
): Promise<GroupTriageResult> {
  let lastError: unknown
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (input.signal?.aborted) {
      throw lastError instanceof Error ? lastError : new AiRequestError('群消息调度已取消')
    }
    try {
      return await triageGroupMessage(input)
    } catch (err) {
      lastError = err
    }
  }
  throw lastError instanceof Error ? lastError : new AiRequestError('群消息调度失败')
}

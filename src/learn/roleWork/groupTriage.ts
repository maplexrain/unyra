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
export const GROUP_TRIAGE_OUTPUT_SHAPE = '{"agentId":"<member id>","reason":"one-sentence reason","confidence":0.0}'

function clip(text: string, max: number): string {
  const oneLine = text.replace(/\s+/g, ' ').trim()
  return oneLine.length > max ? `${oneLine.slice(0, max)}…` : oneLine
}

/** Compress one group message into one line readable by the dispatch agent; a card with no body keeps only its type. */
function historyLine(message: ChannelMessage): string {
  const who =
    message.from.kind === 'user'
      ? 'User'
      : message.from.kind === 'group'
        ? 'Group'
        : message.from.name?.trim() || message.from.id
  const text = clip(message.text || (message.ask ? '(ask form)' : ''), MAX_HISTORY_CHARS)
  const thread = message.threadRootId ? ' [thread]' : ''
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
    .map((agent) => `- ${agent.name} (id: ${agent.id}): ${clip(agent.duty, MAX_AGENT_DUTY_CHARS)}`)
    .join('\n')
  const recent = opts.recent.slice(-MAX_RECENT)
  const history = recent.length ? recent.map(historyLine).join('\n') : '(no earlier group messages)'
  const system = [
    '## Role',
    '',
    'You are the group-message dispatcher agent: decide only which agent in the group should take this user group message.',
    'You do not execute tasks, reply to the user, call tools, or join the group chat; output only one structured result for the system.',
    '',
    '## Current group members',
    '',
    agents || '(no dispatchable members in this group)',
    '',
    '## Recent group chat',
    '',
    history,
    '',
    '## Output',
    '',
    'Output only one JSON object — no Markdown, no explanation, no reasoning trace:',
    GROUP_TRIAGE_OUTPUT_SHAPE,
    '',
    'Rules:',
    '- agentId must be one of the member ids listed above; never fabricate.',
    '- Match by duties: read the member duty descriptions first, then the recent group chat context; custom agents also participate by their own duties — do not force built-in role names only.',
    '- Teaching / Q&A / outlines / web research / browser operations / function-plot fixes → tutor; multi-role collaboration and task dispatch → dispatcher; exam creation / grading → examiner; classroom / experiments → designer.',
    '- Use recent group chat to judge the current context: if inside a task thread, prefer the owner of that task.',
    '- If the user is just chatting, asking identity, or has no clear task, pick the member best suited to catch the message — do not force a domain task just to look reasonable.',
    '- When unsure, pick tutor (the teaching mainline coordinator), not dispatcher by default.',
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

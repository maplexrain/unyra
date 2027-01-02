/**
 * Group message dispatch agent (behind the scenes).
 *
 * When the user posts in the level-1 group chat / comment thread without naming any agent in the
 * body, the host hands the message here for one **narrow one-shot classification**: only judge
 * 'which agent in the group should take it', no task execution, no reply to the user, no entry
 * into the role session.
 *
 * Prompt layout (for prefix-cache hits):
 * - `system`: static dispatcher role + current group members + output contract;
 * - conversation: the **full** group chat before the current message, one message per group
 *   message (user messages as `user`, member messages as `assistant`), oldest → newest;
 * - final `user`: the current message to route.
 *
 * Only when the estimated context exceeds 100k tokens do we extract a running group-chat summary
 * for the older messages and keep a bounded recent tail; the summary is cached per goal so normal
 * consecutive classifications reuse the same prefix.
 */

import { AiRequestError, chatCompleteWith } from '../../ai/client'
import { activeLabel, globalContextWindow, hasApiKey, loadAiSettings, resolveGlobal } from '../../ai/settings'
import { estimateUsage, type ChatMessage } from '../../ai/types'
import type { AgentProfileId } from '../../agent/agentProfile'
import { AGENT_CREATOR_ENABLED } from '../../agent/agentSchema'
import type { ChannelMessage, GroupDelegationRecord } from '../../agent/types'
import { t } from '../../i18n'

/** Member info visible to the dispatch agent; names come from the user's role renames, duties from the runtime roster. */
export interface GroupTriageAgent {
  id: AgentProfileId
  name: string
  duty: string
}

/** Classification result: the system recognizes agentId; reply/reason/confidence are for logs, UI and debugging. */
export interface GroupTriageResult {
  agentId: AgentProfileId
  /** One-sentence visible reply explaining why this agent was chosen (new contract). */
  reply?: string
  /** Backward-compatible short reason (legacy model output without `reply`). */
  reason?: string
  confidence?: number
  /** Estimated input tokens of the dispatcher prompt for this decision (filled by the model path). */
  contextTokens?: number
  /**
   * Cache ledger of the dispatcher request itself: prompt tokens read from cache and total prompt
   * tokens. Absent when the server reported no usage — the UI then says nothing instead of 0%.
   */
  cacheReadTokens?: number
  inputTokens?: number
  /** Active model context window in tokens; omitted when unknown. */
  contextWindow?: number
  /** True when older group history was compressed into a summary before this call. */
  compressed?: boolean
}

export interface GroupTriageInput {
  /** The user's current group message (original text, no host-generated metadata) */
  text: string
  /** All agents currently in the group */
  agents: GroupTriageAgent[]
  /** Full group chat before the current message, oldest → newest (no truncation). */
  history?: ChannelMessage[]
  /** Legacy alias of `history`; kept so older callers/tests keep working. */
  recent?: ChannelMessage[]
  /** Owning goal id, used to cache the rolling summary for this group. */
  goalId?: string
  signal?: AbortSignal
}

/** Test or host-replaced classifier; null = fall back to the real model call. */
export type GroupTriageRunner = (input: GroupTriageInput) => Promise<GroupTriageResult>

/** Compress earlier group messages into a concise factual summary. */
export type GroupHistorySummarizer = (input: {
  history: ChannelMessage[]
  previousSummary?: string
  signal?: AbortSignal
}) => Promise<string>

const MAX_REPLY_CHARS = 200
const MAX_AGENT_DUTY_CHARS = 80
const MAX_SUMMARY_LINE_CHARS = 4000
/** Retry count after classification failure (besides the first call, up to 3 more). */
export const GROUP_TRIAGE_RETRY_LIMIT = 3
/** Overall cap for one classifier request; a stalled gateway call must fail fast instead of blocking dispatch for minutes. */
export const GROUP_TRIAGE_ATTEMPT_TIMEOUT_MS = 10_000
/** Trigger summary compression once the dispatcher context exceeds this many tokens. */
export const GROUP_TRIAGE_CONTEXT_LIMIT = 100_000
/** Newest history kept verbatim after compression. */
export const GROUP_TRIAGE_RECENT_TOKEN_BUDGET = 24_000
/** A single retained tail message is clipped to this many characters after compression. */
const TAIL_MESSAGE_CHAR_CAP = 20_000
/** Input budget for one summarization chunk so the summarizer itself never overflows. */
const SUMMARY_CHUNK_TOKEN_BUDGET = 30_000
const SUMMARY_MAX_CHARS = 2400

/** The classifier outputs only this structure; field names are fixed, the system does not guess a second time. */
export const GROUP_TRIAGE_OUTPUT_SHAPE =
  '{"agentId":"<member id>","reply":"one sentence explaining why you chose this agent","confidence":0.0}'

function clip(text: string, max: number): string {
  const oneLine = text.replace(/\s+/g, ' ').trim()
  return oneLine.length > max ? `${oneLine.slice(0, max)}…` : oneLine
}

function stampOf(ts: number): string {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function whoOf(message: ChannelMessage): string {
  if (message.from.kind === 'user') return 'User'
  if (message.from.kind === 'group') return 'Group'
  return message.from.name?.trim() || message.from.id
}

/** One group message rendered as a single history line readable by the dispatcher. */
export function formatGroupHistoryLine(message: ChannelMessage): string {
  const text =
    message.text.trim() ||
    (message.ask ? '(ask form)' : message.setting ? '(setting change)' : '(empty)')
  const thread = message.threadRootId ? ' [thread]' : ''
  const tags = message.tags?.length ? ' ' + message.tags.map((tag) => `#${tag}`).join(' ') : ''
  const attachments = message.attachments
    ? [message.attachments.images?.length ? `${message.attachments.images.length} image(s)` : '', message.attachments.files?.length ? `${message.attachments.files.length} file(s)` : '']
        .filter(Boolean)
        .join(', ')
    : ''
  const attach = attachments ? ` [attachments: ${attachments}]` : ''
  return `[${stampOf(message.ts)}]${thread} ${whoOf(message)}${tags}: ${text}${attach}`
}

function summaryLineOf(message: ChannelMessage): string {
  return clip(formatGroupHistoryLine(message), MAX_SUMMARY_LINE_CHARS)
}

function historyToChatMessage(message: ChannelMessage, maxChars?: number): ChatMessage {
  const role: ChatMessage['role'] = message.from.kind === 'user' ? 'user' : 'assistant'
  let content = formatGroupHistoryLine(message)
  if (maxChars !== undefined && content.length > maxChars) {
    content = content.slice(0, maxChars) + '… (message clipped; earlier context is in the summary)'
  }
  return { role, content }
}

/** Preferred history field (`history`), falling back to legacy `recent`. */
export function triageHistoryOf(input: Pick<GroupTriageInput, 'history' | 'recent'>): ChannelMessage[] {
  return input.history ?? input.recent ?? []
}

/** Static dispatcher system prompt: role, members and output contract only (no per-call history). */
export function buildGroupTriageSystemPrompt(agents: GroupTriageAgent[]): string {
  const members = agents
    .map((agent) => `- ${agent.name} (id: ${agent.id}): ${clip(agent.duty, MAX_AGENT_DUTY_CHARS)}`)
    .join('\n')
  return [
    '## Role',
    '',
    'You are the group-message dispatcher agent: decide only which agent in the group should take this user group message.',
    'You do not execute tasks, reply to the user, call tools, or join the group chat; output only one structured result for the system.',
    '',
    '## Current group members',
    '',
    members || '(no dispatchable members in this group)',
    '',
    '## Output',
    '',
    'Output only one JSON object — no Markdown, no explanation, no reasoning trace:',
    GROUP_TRIAGE_OUTPUT_SHAPE,
    '',
    'Rules:',
    '- agentId must be one of the member ids listed above; never fabricate.',
    '- `reply` is required: exactly one natural sentence in the user\'s language that names the chosen agent and the concrete reason, e.g. "Choose Tutor: this message asks about the limits concept; the tutor handles the lecture and Q&A." It is shown to the user in the delegation panel; do not output a second sentence or Markdown.',
    '- Match by duties: read the member duty descriptions first, then the group chat history below; custom agents also participate by their own duties — do not force built-in role names only.',
    '- Teaching / Q&A / outlines / web research / browser operations / function-plot fixes / general non-teaching requests (account, avatar, files, sending attachments, schedules) → tutor; exam creation / grading → examiner; classroom / experiments → designer' +
      (AGENT_CREATOR_ENABLED ? '; creating, designing, or customizing a new agent from a description → creator' : '') +
      '.',
    '- Use the earlier group chat to judge the current context: if inside a task thread, prefer the owner of that task; resolve pronouns and follow-ups against that history.',
    '- If the user is just chatting, asking identity, or has no clear task, pick the member best suited to catch the message — do not force a domain task just to look reasonable.',
    '- When unsure, pick tutor (the teaching mainline coordinator).',
  ].join('\n')
}

const SUMMARY_BLOCK_PREFIX =
  '[Earlier group chat summary — reference context for routing, not a new user message]\n\n'

function assembleTriageMessages(
  system: string,
  history: ChannelMessage[],
  text: string,
  summary: string | undefined,
  clipTail: boolean,
): ChatMessage[] {
  const messages: ChatMessage[] = [{ role: 'system', content: system }]
  if (summary?.trim()) messages.push({ role: 'user', content: SUMMARY_BLOCK_PREFIX + summary.trim() })
  for (const item of history) {
    messages.push(historyToChatMessage(item, clipTail ? TAIL_MESSAGE_CHAR_CAP : undefined))
  }
  messages.push({ role: 'user', content: text.trim() })
  return messages
}

/**
 * Build the dispatcher prompt pieces. `system` and `user` stay available for callers that expect
 * the split; `messages` is the cache-friendly full-history conversation (system → history → current).
 */
export function buildGroupTriagePrompt(opts: {
  text: string
  agents: GroupTriageAgent[]
  recent?: ChannelMessage[]
  history?: ChannelMessage[]
  summary?: string
}): { system: string; user: string; messages: ChatMessage[] } {
  const system = buildGroupTriageSystemPrompt(opts.agents)
  const history = opts.history ?? opts.recent ?? []
  return {
    system,
    user: opts.text.trim(),
    messages: assembleTriageMessages(system, history, opts.text, opts.summary, false),
  }
}

/** Full-history dispatcher messages (system + all earlier group messages + current message). */
export function buildGroupTriageMessages(opts: {
  text: string
  agents: GroupTriageAgent[]
  recent?: ChannelMessage[]
  history?: ChannelMessage[]
  summary?: string
}): ChatMessage[] {
  return buildGroupTriagePrompt(opts).messages
}

/** Estimated input tokens of a dispatcher message list. */
export function estimateTriageContextTokens(messages: ChatMessage[]): number {
  return estimateUsage(messages, undefined, '').input
}

/** Estimated tokens for an uncompressed dispatcher context built from `input`. */
export function estimateGroupTriageContextTokens(input: GroupTriageInput): number {
  return estimateTriageContextTokens(buildGroupTriageMessages(input))
}

function safeContextWindow(): number | undefined {
  try {
    const n = globalContextWindow()
    return n > 0 ? n : undefined
  } catch {
    return undefined
  }
}

/** Split history into an older prefix to summarize and a bounded recent tail kept verbatim. */
function splitHistoryForCompression(history: ChannelMessage[]): {
  older: ChannelMessage[]
  tail: ChannelMessage[]
} {
  let cut = history.length
  let used = 0
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const cost = estimateUsage([historyToChatMessage(history[i]!)], undefined, '').input
    if (used + cost > GROUP_TRIAGE_RECENT_TOKEN_BUDGET) break
    used += cost
    cut = i
  }
  if (cut === history.length) cut = Math.max(0, history.length - 1)
  let older = history.slice(0, cut)
  let tail = history.slice(cut)
  // A single huge newest message cannot sit in the verbatim tail; move everything into the summary.
  if (!older.length) {
    older = history
    tail = []
  }
  return { older, tail }
}

function chunkHistoryForSummary(history: ChannelMessage[]): ChannelMessage[][] {
  const chunks: ChannelMessage[][] = []
  let current: ChannelMessage[] = []
  let used = 0
  for (const item of history) {
    const cost = estimateUsage([historyToChatMessage(item, MAX_SUMMARY_LINE_CHARS)], undefined, '').input
    if (current.length && used + cost > SUMMARY_CHUNK_TOKEN_BUDGET) {
      chunks.push(current)
      current = []
      used = 0
    }
    current.push(item)
    used += cost
  }
  if (current.length) chunks.push(current)
  return chunks
}

function fallbackSummary(history: ChannelMessage[]): string {
  const lines = history.slice(-80).map((item) => clip(formatGroupHistoryLine(item), 160))
  return clip(lines.join('\n'), SUMMARY_MAX_CHARS)
}

const SUMMARY_SYSTEM = [
  'You compress earlier group chat history for the group-message dispatcher agent.',
  'Produce a concise, factual running summary in the user\'s language (≤1200 characters).',
  'Keep: the user\'s goals and constraints, tasks assigned and to whom, decisions and deliverables, open threads and unresolved questions, and important entities or file/document names.',
  'Drop greetings, filler, duplicated acknowledgements and raw logs. Never invent facts. Output plain text only (no Markdown heading needed).',
].join('\n')

async function summarizeGroupHistoryWithModel(input: {
  history: ChannelMessage[]
  previousSummary?: string
  signal?: AbortSignal
}): Promise<string> {
  const settings = loadAiSettings()
  if (!hasApiKey(settings)) {
    throw new AiRequestError(`API Key not configured for "${activeLabel(settings)}"; cannot summarize the group chat`)
  }
  const { provider, model } = resolveGlobal(settings)
  const transcript = input.history.map(summaryLineOf).join('\n')
  const user = [
    input.previousSummary ? `## Existing summary\n\n${input.previousSummary}` : '',
    `## New earlier group messages to merge\n\n${transcript}`,
  ]
    .filter(Boolean)
    .join('\n\n')
  const raw = await chatCompleteWith(provider, model, {
    messages: [
      { role: 'system', content: SUMMARY_SYSTEM },
      { role: 'user', content: user },
    ],
    reasoningEffort: 'none',
    temperature: 0.1,
    maxTokens: 1200,
    signal: input.signal,
    purpose: 'other',
  })
  return raw.replace(/\s+/g, ' ').trim()
}

let historySummarizer: GroupHistorySummarizer = summarizeGroupHistoryWithModel

/** Test / host override for summary extraction; null restores the real model summarizer. */
export function setGroupHistorySummarizer(next: GroupHistorySummarizer | null): void {
  historySummarizer = next ?? summarizeGroupHistoryWithModel
}

interface CachedSummary {
  throughMessageId: string
  text: string
}
const summaryCache = new Map<string, CachedSummary>()

/** Clear cached group summaries (tests / goal deletion). */
export function resetGroupTriageSummaryCache(): void {
  summaryCache.clear()
}

export interface PreparedGroupTriageContext {
  messages: ChatMessage[]
  compressed: boolean
  contextTokens: number
  contextWindow?: number
  summary?: string
}

/**
 * Build the final dispatcher messages. Under 100k tokens the full history goes in verbatim.
 * Above 100k: older messages are summarized (incrementally, cached per goal) and only a bounded
 * recent tail stays verbatim; if the model summarizer fails we fall back to a clipped digest.
 */
export async function prepareGroupTriageMessages(input: GroupTriageInput): Promise<PreparedGroupTriageContext> {
  const history = triageHistoryOf(input)
  const system = buildGroupTriageSystemPrompt(input.agents)
  const fullMessages = assembleTriageMessages(system, history, input.text, undefined, false)
  const fullTokens = estimateTriageContextTokens(fullMessages)
  const contextWindow = safeContextWindow()
  if (fullTokens <= GROUP_TRIAGE_CONTEXT_LIMIT || !history.length) {
    return {
      messages: fullMessages,
      compressed: false,
      contextTokens: fullTokens,
      ...(contextWindow ? { contextWindow } : {}),
    }
  }

  const { older, tail } = splitHistoryForCompression(history)
  const cacheKey = `${input.goalId || history[0]?.goalId || 'group'}:${history[0]?.id ?? ''}`
  const cached = summaryCache.get(cacheKey)
  let previousSummary: string | undefined
  let delta = older
  if (cached) {
    const idx = older.findIndex((item) => item.id === cached.throughMessageId)
    if (idx >= 0) {
      previousSummary = cached.text
      delta = older.slice(idx + 1)
    }
  }

  let summary = previousSummary ?? ''
  if (delta.length) {
    try {
      for (const chunk of chunkHistoryForSummary(delta)) {
        const next = (
          await historySummarizer({
            history: chunk,
            ...(previousSummary ? { previousSummary } : {}),
            ...(input.signal ? { signal: input.signal } : {}),
          })
        ).trim()
        if (next) {
          summary = next
          previousSummary = next
        }
      }
    } catch {
      summary = [previousSummary, fallbackSummary(delta)].filter(Boolean).join('\n')
    }
  }
  summary = clip(summary || fallbackSummary(older), SUMMARY_MAX_CHARS)
  const lastOlder = older[older.length - 1]
  if (lastOlder) summaryCache.set(cacheKey, { throughMessageId: lastOlder.id, text: summary })

  const messages = assembleTriageMessages(system, tail, input.text, summary, true)
  return {
    messages,
    compressed: true,
    contextTokens: estimateTriageContextTokens(messages),
    ...(contextWindow ? { contextWindow } : {}),
    summary,
  }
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
 * the host does not misroute. `reply` (one sentence) is preferred; legacy `reason` is preserved
 * when the model returned the old shape.
 */
export function parseGroupTriageOutput(raw: string, allowedIds: readonly AgentProfileId[]): GroupTriageResult | null {
  const obj = extractJsonObject(raw)
  if (!obj) return null
  const agentId = typeof obj.agentId === 'string' ? obj.agentId.trim() : ''
  if (!allowedIds.includes(agentId as AgentProfileId)) return null
  const reply = typeof obj.reply === 'string' ? clip(obj.reply, MAX_REPLY_CHARS) : ''
  const reason = typeof obj.reason === 'string' ? clip(obj.reason, MAX_REPLY_CHARS) : ''
  const confidenceRaw = typeof obj.confidence === 'number' ? obj.confidence : Number.NaN
  const confidence = Number.isFinite(confidenceRaw) ? Math.max(0, Math.min(1, confidenceRaw)) : undefined
  return {
    agentId: agentId as AgentProfileId,
    ...(reply ? { reply } : reason ? { reason } : {}),
    ...(confidence === undefined ? {} : { confidence }),
  }
}

/** The visible one-sentence reply for a result (new `reply` field, falling back to legacy `reason`). */
export function triageReplyOf(result: GroupTriageResult): string {
  return clip(result.reply?.trim() || result.reason?.trim() || '', MAX_REPLY_CHARS)
}

/**
 * Build the persisted delegation record attached to the routed user message: chosen agent, the
 * one-sentence reply, and the dispatcher context usage (tokens + model window when known).
 */
export function createGroupDelegationRecord(
  input: GroupTriageInput,
  target: { id: AgentProfileId; name: string },
  result: GroupTriageResult,
): GroupDelegationRecord {
  const reply = triageReplyOf(result) || t('Chose {0}: auto-dispatched by the scheduler', target.name)
  const contextTokens = Math.max(
    0,
    Math.round(result.contextTokens ?? estimateGroupTriageContextTokens(input)),
  )
  const contextWindow = result.contextWindow ?? safeContextWindow()
  const measured =
    typeof result.cacheReadTokens === 'number' &&
    typeof result.inputTokens === 'number' &&
    Number.isFinite(result.cacheReadTokens) &&
    Number.isFinite(result.inputTokens) &&
    result.inputTokens > 0
      ? { cacheReadTokens: Math.max(0, Math.round(result.cacheReadTokens)), inputTokens: Math.round(result.inputTokens) }
      : null
  return {
    agentId: target.id,
    ...(target.name ? { agentName: target.name } : {}),
    reply,
    contextTokens,
    ...(contextWindow ? { contextWindow } : {}),
    ...(measured ?? {}),
    ...(result.compressed ? { compressed: true } : {}),
    ts: Date.now(),
  }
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
    throw new AiRequestError(`API Key not configured for "${activeLabel(settings)}"; group message triage is unavailable`)
  }
  const { provider, model } = resolveGlobal(settings)
  const prepared = await prepareGroupTriageMessages(input)
  /** The dispatcher's own request usage; the notice under the routed message shows its cache rate */
  let requested: { cacheRead: number; input: number; estimated: boolean } | null = null
  const controller = new AbortController()
  const onOuterAbort = (): void => controller.abort()
  if (input.signal) {
    if (input.signal.aborted) controller.abort()
    else input.signal.addEventListener('abort', onOuterAbort, { once: true })
  }
  let timeoutTimer: ReturnType<typeof setTimeout> | null = null
  let raw = ''
  try {
    raw = await Promise.race([
      chatCompleteWith(provider, model, {
        messages: prepared.messages,
        // Classification is a very short task: no thinking, low randomness, low output budget; json lets supporting endpoints return JSON directly.
        reasoningEffort: 'none',
        temperature: 0.1,
        maxTokens: 400,
        json: true,
        signal: controller.signal,
        purpose: 'other',
        onUsage: (usage) => {
          requested = { cacheRead: Math.max(0, usage.cacheRead), input: Math.max(0, usage.input), estimated: usage.estimated === true }
        },
      }),
      new Promise<never>((_, reject) => {
        timeoutTimer = setTimeout(() => {
          controller.abort()
          reject(new AiRequestError(t('The response timed out; the connection may have dropped')))
        }, GROUP_TRIAGE_ATTEMPT_TIMEOUT_MS)
      }),
    ])
  } finally {
    if (timeoutTimer) clearTimeout(timeoutTimer)
    input.signal?.removeEventListener('abort', onOuterAbort)
  }
  const allowedIds = input.agents.map((agent) => agent.id)
  const parsed = parseGroupTriageOutput(raw, allowedIds)
  if (!parsed) throw new AiRequestError('The group message triage returned an invalid JSON structure')
  const reply = triageReplyOf(parsed)
  // An estimate is not a measurement: without server usage there is no hit rate, and claiming 0%
  // would read as 'nothing was cached' — the notice shows nothing instead.
  const usage = requested as { cacheRead: number; input: number; estimated: boolean } | null
  const measured = usage && !usage.estimated && usage.input > 0 ? usage : null
  return {
    ...parsed,
    ...(reply ? { reply } : {}),
    contextTokens: prepared.contextTokens,
    ...(prepared.contextWindow ? { contextWindow: prepared.contextWindow } : {}),
    ...(measured ? { cacheReadTokens: measured.cacheRead, inputTokens: measured.input } : {}),
    ...(prepared.compressed ? { compressed: true } : {}),
  }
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
      throw lastError instanceof Error ? lastError : new AiRequestError('Group message triage cancelled')
    }
    try {
      return await triageGroupMessage(input)
    } catch (err) {
      lastError = err
    }
  }
  throw lastError instanceof Error ? lastError : new AiRequestError('Group message triage failed')
}
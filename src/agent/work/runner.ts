/**
 * Executor for one work task: restore its own history → run a full runAgent loop →
 * extract the delivery and token tally. Framework-agnostic (no React import); tests
 * drive it with a fake stream.
 *
 * Shares the same runAgent loop, the same event accumulator (applyEvent), and history
 * restoration (toChatHistory) with the role runtime; work history must also mirror
 * byte-for-byte, and its ledger is kept separate from role sessions by workId.
 */
import type { ReasoningEffort, StreamFn } from '../../ai/types'
import type { ResolvedProvider } from '../../ai/client'
import { runAgent, type AgentInjection } from '../runtime'
import type { AgentEvent, AgentPart, AgentTool, ConversationMessage, MessageUsage } from '../types'
import { applyEvent } from '../../learn/agent/events'
import { toChatHistory } from '../../learn/agent/history'
import { serverToolDeclarations } from '../../ai/serverTools'
import { SERVER_WEB_PREFLIGHT_SYSTEM, taskNeedsServerWeb, webPreflightContext } from './webPreflight'

export type WorkRunStatus = 'complete' | 'incomplete' | 'interrupted' | 'error'

export interface WorkRunOutcome {
  status: WorkRunStatus
  /** Delivery: the body of the last segment (since the previous boundary). null on interruption / error / tool-only turn */
  delivery: string | null
  /** Parts since the previous boundary (solidified into a reply message when the manager closes) */
  parts: AgentPart[]
  usage: MessageUsage | null
  error?: string
}

export interface WorkRunInjection {
  text: string
  /** Runs after flush: lands this injection's task message into work.messages in the correct order */
  commit?: () => void
}

export interface WorkRunOptions {
  system: string
  /** Work session id: injections and ledger are keyed by it */
  workId: string
  /**
   * Stable gateway cache session shared by this agent's works (see ai/cacheSession). Without
   * it the gateway derives X-Conversation-ID from the first user message, which is unique per
   * work and makes every new work's first request miss the prompt cache.
   */
  session?: string
  /** All messages in the session right now, **including the just-appended task** (the last entry should be this task) */
  messages: ConversationMessage[]
  /** Images and attachment texts referenced in history (omitted = restore text only; work must not drop attachments forwarded from role) */
  images?: Map<string, { mime: string; data: string }>
  files?: Map<string, string>
  tools: AgentTool[]
  provider: ResolvedProvider
  model: string
  effort?: ReasoningEffort
  contextWindow: number
  signal?: AbortSignal
  onEvent?: (e: AgentEvent) => void
  /** Returns the cumulative tally of the current run each time a **single request** completes, for live display in the right-side work list */
  onUsage?: (usage: MessageUsage) => void
  /** Instructions the role adds while work runs: inserted at the "current message complete" boundary */
  injections?: {
    pull: () => WorkRunInjection | null
    flush: (parts: AgentPart[]) => void
    append: (injection: WorkRunInjection) => void
  }
  stream?: StreamFn
  /** Retry wait injection for deterministic runner tests and custom hosts. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  /**
   * "Park the run" predicate, asked by the loop before each hop. The work layer passes the browser
   * handoff state here: the page went to the person, so the work stops instead of talking to nobody.
   */
  pauseRequested?: () => boolean
}

/** Delivery = the body of the last segment (after all tools have run) */
export function deliveryOf(parts: AgentPart[]): string | null {
  let lastTool = -1
  parts.forEach((p, i) => {
    if (p.type === 'tool') lastTool = i
  })
  const text = parts
    .slice(lastTool + 1)
    .filter((p) => p.type === 'text')
    .map((p) => p.text)
    .join('')
    .trim()
  return text || null
}

export async function runWorkTask(opts: WorkRunOptions): Promise<WorkRunOutcome> {
  let parts: AgentPart[] = []
  const tally = { context: 0, total: 0, output: 0, read: 0, miss: 0, estimated: false, tps: 0 }
  let sawNotice = false
  let errorMessage: string | undefined

  const usageSnapshot = (): MessageUsage | null =>
    tally.total
      ? {
          contextTokens: tally.context,
          contextWindow: opts.contextWindow,
          totalTokens: tally.total,
          outputTokens: tally.output,
          cacheReadTokens: tally.read,
          cacheMissTokens: tally.miss,
          estimated: tally.estimated,
          ...(tally.tps ? { tps: tally.tps } : {}),
        }
      : null

  const tallyUsage = (e: AgentEvent): void => {
    if (e.type !== 'usage') return
    tally.context = e.usage.input
    tally.total += e.usage.input
    tally.output += e.usage.output
    tally.read += e.usage.cacheRead
    tally.miss += Math.max(0, e.usage.input - e.usage.cacheRead)
    tally.estimated = tally.estimated || e.usage.estimated === true
    if (e.usage.tps) tally.tps = e.usage.tps
    // Push a tally as soon as a request completes; do not wait for the whole loop to close before showing context usage
    const live = usageSnapshot()
    if (live) opts.onUsage?.(live)
  }

  const lastTask = opts.messages[opts.messages.length - 1]
  const taskText = lastTask?.parts
    .filter((p): p is Extract<AgentPart, { type: 'text' }> => p.type === 'text')
    .map((p) => p.text)
    .join('') ?? ''
  /**
   * First run a "server-tools-only" retrieval, then let the main work write the delivery
   * with local execute. The two cannot be in the same request: in practice DeepSeek picks
   * execute when it sees both execute and deepseek_web_search, even when the prompt
   * explicitly asks for web access.
   */
  let mainSystem = opts.system
  const hasServerWeb = serverToolDeclarations(opts.provider, opts.model).length > 0
  if (hasServerWeb && taskNeedsServerWeb(taskText)) {
    const searchParts: AgentPart[] = []
    let preflightError: string | undefined
    try {
      await runAgent({
        provider: opts.provider,
        model: opts.model,
        system: SERVER_WEB_PREFLIGHT_SYSTEM,
        messages: toChatHistory(opts.messages, opts.images, opts.files ? { files: opts.files } : undefined),
        tools: [],
        ctx: { nodeId: null, goalId: '' },
        signal: opts.signal,
        ...(opts.effort ? { reasoningEffort: opts.effort } : {}),
        enableServerTools: true,
        ...(opts.stream ? { stream: opts.stream } : {}),
        sleep: opts.sleep,
        onEvent: (e) => {
          tallyUsage(e)
          if (e.type === 'error') preflightError = e.message
          applyEvent(searchParts, e)
          // Only push web cards to the UI live; the preflight retrieval's reasoning/body
          // does not enter the main work's parts, otherwise the final delivery double-counts this summary.
          if (e.type === 'web-tool-start' || e.type === 'web-tool-end' || e.type === 'web-tools-final') {
            applyEvent(parts, e)
            opts.onEvent?.(e)
          }
        },
      })
      const block = webPreflightContext(searchParts, deliveryOf(searchParts))
      // Append at the END of the system prompt: all static content stays bit-identical so the
      // prompt cache keeps hitting the whole work system; only this dynamic tail changes per run.
      // The static web policy in <web_search_policy> points here ("end of this system prompt").
      if (block) mainSystem = opts.system + '\n\n' + block
      else
        mainSystem =
          opts.system +
          '\n\n' +
          `<web_preflight_failed>Server-side web preflight search returned no sources${preflightError ? ` (${preflightError})` : ''}. Do not use curl/api.process to impersonate server-side search; when external facts are needed, state that the tool returned no results.</web_preflight_failed>`
    } catch (err) {
      if (opts.signal?.aborted) throw err
      // A preflight failure must not fail the whole work: the main work can continue on
      // local capabilities, but the model is told it got no server source this time.
      mainSystem =
        opts.system +
        '\n\n' +
        '<web_preflight_failed>Server-side web preflight search failed or returned no sources. Do not use curl/api.process to impersonate server-side search; when external facts are needed, state that the tool returned no results.</web_preflight_failed>'
    }
  }

  const atBoundary = async (): Promise<AgentInjection | null> => {
    if (!opts.injections) return null
    const injection = opts.injections.pull()
    if (!injection) return null
    if (parts.length) {
      opts.injections.flush(parts)
      parts = []
    }
    opts.injections.append(injection)
    return { role: 'user', content: injection.text }
  }

  await runAgent({
    provider: opts.provider,
    model: opts.model,
    system: mainSystem,
    messages: toChatHistory(opts.messages, opts.images, opts.files ? { files: opts.files } : undefined),
    tools: opts.tools,
    ctx: { nodeId: null, goalId: '' },
    signal: opts.signal,
    ...(opts.session ? { cacheSession: opts.session } : {}),
    ...(opts.effort ? { reasoningEffort: opts.effort } : {}),
    /** Networked server-side tools are exposed to work only; the main work no longer declares them, so the model does not take the wrong turn between execute and search */
    enableServerTools: false,
    injections: atBoundary,
    ...(opts.pauseRequested ? { pauseRequested: opts.pauseRequested } : {}),
    ...(opts.stream ? { stream: opts.stream } : {}),
    sleep: opts.sleep,
    onEvent: (e) => {
      // Informational retry notices can be followed by a successful response. Only
      // warning notices describe a response that ended without completing the task.
      if (e.type === 'notice' && e.level === 'warn') sawNotice = true
      if (e.type === 'error') errorMessage = e.message
      tallyUsage(e)
      applyEvent(parts, e)
      opts.onEvent?.(e)
    },
  })

  const status: WorkRunStatus = opts.signal?.aborted
    ? 'interrupted'
    : errorMessage
      ? 'error'
      : sawNotice
        ? 'incomplete'
        : 'complete'
  const usage: MessageUsage | null = usageSnapshot()
  return {
    status,
    delivery: status === 'interrupted' ? null : deliveryOf(parts),
    parts,
    usage,
    ...(errorMessage ? { error: errorMessage } : {}),
  }
}

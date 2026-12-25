import type {
  ChatMessage,
  ReasoningEffort,
  StreamChatOptions,
  StreamChatResult,
  StreamFn,
} from '../ai/types'
import { streamChatWith, type ResolvedProvider } from '../ai/client'
import { estimateUsage } from '../ai/types'
import { imagePart, textPart } from '../ai/content'
import {
  MAX_TOOL_IMAGES,
  TOOL_IMAGE_NOTE,
  type AgentContext,
  type AgentEvent,
  type AgentTool,
  type AgentToolResult,
  type MessageImage,
} from './types'
import { MAX_REQUEST_RETRIES, isRetryable, retryDelayMs, sleepMs } from './retry'
import { t } from '../i18n'

/**
 * Agent runtime: one "think → tool → observe → think again" loop.
 *
 * Stays framework-agnostic: it only depends on the streaming completion in ai/client and an
 * array of tools, and pushes process increments to the caller for rendering via onEvent. The
 * tool set and prompts are all injected externally, so changing the scenario / adding tools
 * does not touch this file; swapping the AI provider does not either — provider info comes in
 * wholesale from AgentRunOptions.provider, and this layer knows no specific vendor.
 *
 * On "abnormal termination": the model side has several paths that end a generation early;
 * early versions silently ended with done, and the user saw "the answer vanished halfway".
 * Each is caught here:
 * 1. finish_reason is not stop / tool_calls (length, content_filter,
 *    insufficient_system_resource, etc.) — this turn's output is incomplete;
 * 2. the stream breaks midway — covered by the idle timeout in ai/client, an error reaches here.
 * Both cases emit a notice event so the UI can tell the user clearly "why it stopped and how
 * to continue".
 *
 * On "request failure": a failed request no longer ends the turn directly; it backs off and
 * resends per agent/retry criteria, **at most 5 times** (network flakiness, 5xx, and rate
 * limits are worth retrying; 401s are not — resending them never turns green). A retry event
 * fires before resending; the UI should withdraw the text already spoken on that run: the
 * resend regenerates from scratch, and keeping it would stack two answers.
 *
 * The loop has no round cap and single-turn output has no cap: long tasks (write structure →
 * expand one by one → set questions) finish when the model decides; when interruption is
 * needed the user clicks "stop".
 */

/** One piece of content injected at a boundary: the role is decided by the caller — declarations go to the assistant side, instructions to the user side (see injections) */
export interface AgentInjection {
  role: 'user' | 'assistant'
  content: string
  reasoning_content?: string
}

export interface AgentRunOptions {
  /** Current provider (including baseUrl / Key / quirks), resolved and injected by ai/settings */
  provider: ResolvedProvider
  model: string
  system: string
  /** Conversation history (excluding system); the last entry should be this turn's user input */
  messages: ChatMessage[]
  /**
   * Tools available this turn. Usually there is only one execute now (the model writes a JS
   * orchestration), but the runtime does not assume that — declare as many as given, execute
   * whichever is called.
   */
  tools: AgentTool[]
  ctx: AgentContext
  onEvent: (e: AgentEvent) => void
  signal?: AbortSignal
  temperature?: number
  /** Reasoning level (low / high / max); omit to leave the field unset and let the model choose */
  reasoningEffort?: ReasoningEffort
  /**
   * Read images attached by tools (the Agent attached one via a view/screenshot api) into
   * base64.
   *
   * The runtime itself does not touch the filesystem: read whatever is given (same path as
   * images in user messages, see loadImagesById in learn/images). Without injection it
   * degrades to "cannot attach images": the model gets a text reply but sees no image — so
   * the production path must inject it.
   */
  loadImages?: (images: MessageImage[]) => Promise<Map<string, { mime: string; data: string }>>
  /** Streaming completion implementation; the real client is the default, a stub can be injected for tests */
  stream?: StreamFn
  /**
   * Passed true only by the work run layer: allows declaring DeepSeek server-side web tools,
   * and lands search/page-read events in the thinking list. role and free chat do not pass it.
   */
  enableServerTools?: boolean
  /**
   * Stable gateway session key (see ai/cacheSession): forwarded to the AI client as the
   * X-Magpie-Session header so Magpie/WorkBuddy can give this loop a stable X-Conversation-ID
   * instead of deriving a new one from the chat's first user message.
   */
  cacheSession?: string
  /**
   * Backoff wait between retries; defaults to sleepMs in agent/retry (interruptible by
   * abort). Injectable for the same reason as testing: no need to actually wait through the
   * backoff tiers.
   */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  /**
   * Intervention channel (message-boundary hook, shared by the tutor's prompt modules and the
   * sub-agent's intervention instructions): pulled once at the "current message is complete"
   * boundary (after tool results, or after a tool-call-less message finishes); returns the
   * content to insert, null otherwise. **The role is given by the caller**: "how to do it"
   * declarations (prompt modules) go to the assistant side, "what to do" instructions (sub-agent
   * intervention) go to the user side — the same split is in personaMessage. The insertion
   * enters history as a message of the matching role; the caller keeps its own session ledger
   * in sync (mirror discipline). It never interrupts a half-written output: while streaming
   * continues, insertion happens only after a message is complete.
   */
  injections?: () => Promise<AgentInjection | null>
  /**
   * Parked-on-purpose check, asked at the same boundary as `signal.aborted`: before every hop.
   *
   * Used by handoff: the page is handed to the person and the run must **stop before the next step**
   * instead of either blocking inside the tool call or burning turns while nobody is there. Ending
   * here is a normal end of turn (no error, nothing cut off — the current hop already finished).
   */
  pauseRequested?: () => boolean
}

/** Insufficient server resources count as a transient fault: number of automatic retries allowed for an "empty result" */
const MAX_RESOURCE_RETRIES = 2

/** Rolling window width (ms) for real-time output speed: only the throughput of the last few seconds (see the ticker note) */
const PACE_WINDOW_MS = 3000

/** Explanation of non-normal finish reasons; stop / tool_calls / null mean normal */
const ABNORMAL_REASON: Record<string, string> = {
  length: 'The model output hit the length limit and was truncated',
  content_filter: 'The output was truncated by a content safety policy',
  insufficient_system_resource: 'The server ran short of resources and the output was interrupted',
}

function describeReason(reason: string | null): string | null {
  if (!reason || reason === 'stop' || reason === 'tool_calls') return null
  const known = ABNORMAL_REASON[reason]
  return known ? t(known) : t('Generation ended early (finish_reason={0})', reason)
}

/**
 * Queue intervention content. DeepSeek strictly requires "the message before an assistant must
 * be a user" — if an intervention declaration follows a tool message or another assistant
 * (the normal case in the tool loop), queuing it as assistant gets a 400 (an assistant
 * message must follow a user message). Fall back to user in that case: the "what to do"
 * instruction keeps its semantics intact; only the declared persona tone is lost.
 */
function pushInjection(
  messages: Array<{ role: string; content: unknown; reasoning_content?: string }>,
  injected: { role: 'user' | 'assistant'; content: unknown; reasoning_content?: string },
): void {
  const prev = messages[messages.length - 1]
  const role = injected.role === 'assistant' && (!prev || prev.role !== 'user') ? 'user' : injected.role
  messages.push({
    role,
    content: injected.content,
    ...(injected.reasoning_content !== undefined ? { reasoning_content: injected.reasoning_content } : {}),
  })
}

/**
 * One tool call: argument parsing and tool exceptions are both caught here, never thrown to
 * the runtime loop. An undeclared tool name (the model makes it up) also reports an error
 * only, without interrupting the turn.
 */
async function runTool(
  tools: AgentTool[],
  name: string,
  argsJson: string,
  ctx: AgentContext,
  signal?: AbortSignal,
): Promise<AgentToolResult> {
  const tool = tools.find((t) => t.name === name)
  if (!tool) return { ok: false, content: 'Unknown tool: ' + name }
  let args: Record<string, unknown> = {}
  const raw = argsJson?.trim()
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw)
      if (parsed && typeof parsed === 'object') args = parsed as Record<string, unknown>
    } catch {
      return { ok: false, content: 'Tool arguments are not valid JSON; call again with valid arguments' }
    }
  }
  try {
    return await tool.run(args, ctx, signal)
  } catch (err) {
    return { ok: false, content: err instanceof Error ? err.message : 'Tool execution failed' }
  }
}

export async function runAgent(opts: AgentRunOptions): Promise<void> {
  const { provider, model, system, ctx, onEvent, signal } = opts
  const messages: ChatMessage[] = [{ role: 'system', content: system }, ...opts.messages]
  const toolSchema = opts.tools.map((t) => ({
    type: 'function' as const,
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }))
  // Default to the real client; a stub can be injected for tests, driving the whole loop offline
  const call = (o: StreamChatOptions): Promise<StreamChatResult> =>
    opts.stream ? opts.stream(o) : streamChatWith(provider, model, { ...o, purpose: 'chat' })
  // Backoff between retries; a stub can be injected for tests, no real waiting needed (see AgentRunOptions.sleep)
  const sleep = opts.sleep ?? sleepMs
  let resourceRetries = 0
  /** How many retries this hop has used (the closing "retried N times" line needs it; reset at each hop start) */
  let retriesUsed = 0

  /**
   * Report one request's usage; when the server does not return it, estimate by character
   * count and mark it as estimated.
   *
   * Both tps readings have a **plausibility threshold** (real streaming is nowhere near
   * "fifty million tok/s"; such a number only comes from "the gateway buffers the whole segment
   * and hammers it down in one last blow" — all chunks arrive almost together, first-to-last
   * shrinks to 1ms):
   * - first-to-last < 500ms: the two timing ends almost coincide, this "average speed" is
   *   meaningless, not reported;
   * - computed > 1000 tok/s: no model is truly that fast; above it treated as a buffering
   *   illusion and likewise not reported.
   * The real-time speed in the UI comes from the rolling window (see the ticker below); the
   * precise value here replaces it only when trustworthy.
   */
  const reportUsage = (result: StreamChatResult, pace: { first: number; last: number }): void => {
    const usage = result.usage ?? estimateUsage(messages, toolSchema, result.content)
    const elapsedMs = pace.last - pace.first
    const raw = elapsedMs >= 500 ? Math.round(usage.output / (elapsedMs / 1000)) : undefined
    const tps = raw !== undefined && raw <= 1000 ? raw : undefined
    onEvent({ type: 'usage', usage: tps ? { ...usage, tps } : usage })
  }

  // No round cap: the loop ends only when "the model stops itself" or "error/cancel". The old
  // maxSteps hard-stopped long tasks (write structure, expand one by one, set questions) midway,
  // and the user saw "the answer vanished halfway". The real fallback is the cancel button and
  // the error handling below.
  try {
    for (;;) {
      if (signal?.aborted) {
        onEvent({ type: 'done' })
        return
      }
      // Handed the page to the person: stop before the next step rather than talk to nobody.
      if (opts.pauseRequested?.()) {
        onEvent({ type: 'done' })
        return
      }
      /*
       * Fire one request (with this run's stopwatch).
       *
       * Factored into a function because **a retry is just resending**: the stopwatch and
       * rolling window both start over — the previous run broke halfway, and those samples are
       * voided along with it.
       */
      const requestOnce = async (): Promise<{
        result: StreamChatResult
        pace: { first: number; last: number }
      }> => {
        /** Timestamps of the first and last body chunk: used at the end to compute "this hop's average speed" (thresholds: see reportUsage) */
        const pace = { first: 0, last: 0 }
        /**
         * Real-time speed: **a rolling window of the last 3 seconds**. Each body chunk records
         * (timestamp, estimated tokens); once a second "tokens in the window ÷ actual window
         * span" is recomputed.
         *
         * Why not the "cumulative average since the first chunk": it distorts in two real
         * scenarios — the dense opening chunks push the average sky-high (later slowdown still
         * leaves it stuck), and during a thinking pause the accumulated time keeps rising while
         * the average drags toward 0. The rolling window looks only at the last few seconds,
         * speed changes show immediately, and a sudden burst naturally slides out after 3s.
         */
        const samples: Array<{ at: number; tokens: number }> = []
        const ticker = setInterval(() => {
          const now = Date.now()
          while (samples.length && samples[0].at < now - PACE_WINDOW_MS) samples.shift()
          if (!samples.length) return
          const spanMs = now - samples[0].at
          // Do not emit while the window is under 1 second: the "speed" of a whole block hammered down at once is just noise
          if (spanMs < 1000) return
          const sum = samples.reduce((n, s) => n + s.tokens, 0)
          // Same ceiling as reportUsage: real streaming never exceeds 1000 tok/s
          const tps = Math.min(1000, Math.round(sum / (spanMs / 1000)))
          if (tps > 0) onEvent({ type: 'pace', tps })
        }, 1000)
        try {
          const result = await call({
            messages,
            tools: toolSchema,
            ...(opts.cacheSession ? { cacheSession: opts.cacheSession } : {}),
            temperature: opts.temperature ?? 0.5,
            /**
             * Normally do not pass maxTokens: leave single-turn output length to the model /
             * server default, so our cap does not truncate output before the model finishes.
             *
             * But if the provider declares a hard ceiling (e.g. the Command Code gateway's
             * 64000, exceeding it is rejected), or the user explicitly entered a value in
             * settings, it must be passed — provider.maxTokens already merges these two sources
             * in resolveProvider of ai/settings.
             */
            maxTokens: provider.maxTokens,
            signal,
            reasoningEffort: opts.reasoningEffort,
            enableServerTools: opts.enableServerTools,
            onDelta: (d) => {
              if (d.serverTool) {
                if (d.serverTool.type === 'call_started') {
                  onEvent({ type: 'web-tool-start', step: d.serverTool.step, call: d.serverTool.call })
                } else if (d.serverTool.type === 'call_completed') {
                  onEvent({ type: 'web-tool-end', step: d.serverTool.step, call: d.serverTool.call })
                }
              }
              if (d.reasoning) onEvent({ type: 'thinking', delta: d.reasoning })
              if (d.content) {
                const now = Date.now()
                // The stopwatch starts at the first body chunk (thinking chunks do not count — they are not output for the user)
                if (!pace.first) pace.first = now
                pace.last = now
                // Token estimate for this chunk: same basis as estimateUsage (1 CJK char = 1 token, others about 4 chars = 1)
                let cjk = 0
                for (const ch of d.content) if ((ch.codePointAt(0) ?? 0) > 0x2e7f) cjk++
                samples.push({ at: now, tokens: Math.ceil(cjk + (d.content.length - cjk) / 4) })
                onEvent({ type: 'text', delta: d.content })
              }
            },
          })
          return { result, pace }
        } finally {
          clearInterval(ticker)
        }
      }

      /*
       * On failure, back off and resend, up to MAX_REQUEST_RETRIES times (which errors are
       * worth resending: see agent/retry). The budget is **per hop**: once this hop passes, the
       * next hop starts counting from 0 again.
       */
      retriesUsed = 0
      let result: StreamChatResult
      for (;;) {
        try {
          const shot = await requestOnce()
          result = shot.result
          reportUsage(shot.result, shot.pace)
          if (shot.result.serverToolCalls?.length) {
            onEvent({ type: 'web-tools-final', steps: shot.result.serverToolCalls })
          }
          break
        } catch (err) {
          // The user clicked "stop": do not retry, hand off to the outermost layer to close as cancelled
          if (signal?.aborted) throw err
          const why = err instanceof Error ? err.message : t('The AI request failed')
          if (retriesUsed >= MAX_REQUEST_RETRIES || !isRetryable(err)) throw err
          retriesUsed++
          /*
           * The retry event must be ordered **before** notice: it makes the UI withdraw the
           * half body already spoken this run (the resend regenerates from scratch, keeping it
           * would stack two segments), while notice is this run's new content.
           */
          onEvent({ type: 'retry', attempt: retriesUsed, max: MAX_REQUEST_RETRIES, message: why })
          onEvent({
            type: 'notice',
            level: 'info',
            message: t(
              'The request failed: {0}; retrying (attempt {1}/{2})...',
              why,
              retriesUsed,
              MAX_REQUEST_RETRIES,
            ),
          })
          await sleep(retryDelayMs(retriesUsed), signal)
          // Aborted during backoff: close as cancelled the same way (no need to wait out the tier before resending)
          if (signal?.aborted) throw err
        }
      }

      const abnormal = describeReason(result.finishReason)
      if (abnormal) {
        // The output is semantically incomplete: tool arguments may have been cut into illegal JSON and must never be executed
        const nothingUseful = !result.content && result.toolCalls.length === 0
        if (
          result.finishReason === 'insufficient_system_resource' &&
          nothingUseful &&
          resourceRetries < MAX_RESOURCE_RETRIES
        ) {
          resourceRetries++
          onEvent({
            type: 'notice',
            level: 'info',
            message: t('{0}; retrying automatically (attempt {1})...', abnormal, resourceRetries),
          })
          continue
        }
        onEvent({
          type: 'notice',
          level: 'warn',
          message: t(
            '{0}. This turn may be incomplete{1}; reply "Continue" and I will pick it up from there.',
            abnormal,
            result.toolCalls.length ? t(' (pending tool calls were discarded)') : '',
          ),
        })
        onEvent({ type: 'done' })
        return
      }

      if (result.toolCalls.length) {
        /*
         * Sanitize arguments into legal JSON before backfilling history (see sanitizeArgs).
         * The tool-card event must store the same copy: it is the source of next-turn history
         * restoration — one character difference between the two invalidates the server's
         * prefix cache for the whole segment from that message on.
         */
        const toolCalls = result.toolCalls.map((tc) => ({
          id: tc.id,
          name: tc.name,
          arguments: sanitizeArgs(tc.arguments),
        }))
        // Write this assistant reply (including tool calls) back to history, then execute tools
        // one by one. Thinking-mode return contract: this message must carry this hop's
        // reasoning_content (GLM/DeepSeek V4 returns 400 without it); key order must match the
        // restoration mirror in learn/agent/history exactly.
        messages.push({
          role: 'assistant',
          content: result.content || null,
          ...(result.reasoning ? { reasoning_content: result.reasoning } : {}),
          ...(result.serverToolCalls?.length ? { server_tool_calls: result.serverToolCalls } : {}),
          tool_calls: toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function' as const,
            function: { name: tc.name, arguments: tc.arguments },
          })),
        })
        /** Images attached back by the tools during this run (after dedup); see the attached-image note below */
        const attached: MessageImage[] = []
        const seen = new Set<string>()
        for (const tc of toolCalls) {
          // Stop before starting another side effect from this response. An in-flight
          // tool gets its own signal and can finish its cancellation cleanup first.
          if (signal?.aborted) {
            onEvent({ type: 'done' })
            return
          }
          onEvent({ type: 'tool-call', id: tc.id, name: tc.name, args: tc.arguments })
          const r = await runTool(opts.tools, tc.name, tc.arguments, ctx, signal)
          onEvent({
            type: 'tool-result',
            id: tc.id,
            name: tc.name,
            result: r.content,
            ok: r.ok,
            // Call-level failure (see AgentToolResult.soft): the UI uses yellow rather than red based on this
            ...(r.soft ? { soft: true } : {}),
            ...(r.images?.length ? { images: r.images } : {}),
          })
          messages.push({ role: 'tool', tool_call_id: tc.id, content: r.content })
          for (const img of r.images ?? []) {
            if (seen.has(img.id) || attached.length >= MAX_TOOL_IMAGES) continue
            seen.add(img.id)
            attached.push(img)
          }
        }
        /**
         * Images go in **one separate user message**, after all this run's tool results.
         *
         * Why not stuff them into the tool message: all four protocols carry tool results as
         * plain text only (see the type notes in ai/types and the plainText calls in each
         * adapter); stuffing them in drops them silently, and the model gets a "image attached"
         * sentence but sees nothing. The order must not change either: tool messages must follow
         * assistant.tool_calls directly, and images can only go after them.
         */
        if (attached.length && opts.loadImages) {
          const table = await opts.loadImages(attached)
          const parts = attached
            .map((img) => {
              const data = table.get(img.id)
              return data ? imagePart(data.mime, data.data) : null
            })
            .filter((p): p is ReturnType<typeof imagePart> => p !== null)
          if (parts.length) {
            messages.push({ role: 'user', content: [textPart(TOOL_IMAGE_NOTE), ...parts] })
          }
        }
        resourceRetries = 0
        // apis like ask / wait keep waiting until a user action; if the user clicked "stop"
        // right now, close directly instead of finishing the remaining post-abort hops
        if (signal?.aborted) {
          onEvent({ type: 'done' })
          return
        }
        /*
         * Intervention channel: the current message (with tool results) is complete. If there is
         * content, insert it into history under the role given by the caller — "how to do it"
         * declarations (prompt modules) are assistant, "what to do" instructions (sub-agent
         * intervention) are user; the model sees it on the next hop before continuing; without
         * content, proceed to the next hop as usual.
         */
        if (opts.injections) {
          const injected = await opts.injections()
          if (injected !== null) {
            pushInjection(messages, injected)
          }
        }
        /*
         * Hop boundary: this hop ends here; the next hop begins below. It serves only history
         * restoration — parts are a flat event stream, "two calls in the same hop" and "two
         * adjacent hops" look the same, and only here are they distinguishable (see the hop
         * note in agent/types). Emit only when truly entering the next hop: the
         * insufficient_system_resource retry pushes no messages, and emitting would conjure an
         * empty hop.
         */
        onEvent({ type: 'hop' })
        continue
      }

      /*
       * No tool calls should close the turn; but when the intervention channel still holds
       * content, treat it as a new round: this final message is added to history only now (it
       * does not enter on a normal close — if the loop continues it must enter, for the mirror
       * to match), the injected content follows under the caller's role (same as above:
       * declaration assistant / instruction user), and the model continues from there.
       */
      if (opts.injections) {
        const injected = await opts.injections()
        if (injected !== null) {
          if (result.content)
            messages.push({
              role: 'assistant',
              content: result.content,
              ...(result.reasoning ? { reasoning_content: result.reasoning } : {}),
            })
          messages.push({
            role: injected.role,
            content: injected.content,
            ...(injected.reasoning_content !== undefined
              ? { reasoning_content: injected.reasoning_content }
              : {}),
          })
          onEvent({ type: 'hop' })
          continue
        }
      }
      // No tool calls means this turn's task converged; close normally
      onEvent({ type: 'done' })
      return
    }
  } catch (err) {
    if (signal?.aborted) {
      onEvent({ type: 'done' })
      return
    }
    const why = err instanceof Error ? err.message : t('The AI request failed')
    onEvent({
      type: 'error',
      // If retries were used, say how many: otherwise the user only sees the last error,
      // not knowing they already waited five rounds in vain (and whether to check the network or the Key)
      message: retriesUsed > 0 ? t('Still failing after {0} retries: {1}', retriesUsed, why) : why,
    })
  }
}

/**
 * Tool arguments backfilled to the API must be a legal JSON string, otherwise the next request
 * is rejected by the server. Normal arguments are backfilled as-is; in abnormal cases such as
 * truncation, fall back to an empty object so the tool still reports "arguments are not legal
 * JSON".
 */
function sanitizeArgs(raw: string): string {
  try {
    JSON.parse(raw)
    return raw
  } catch {
    return '{}'
  }
}

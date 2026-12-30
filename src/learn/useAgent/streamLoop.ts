/**
 * Streaming loop of the useAgent tutor turn (carried over verbatim from useAgent.ts): one
 * runAgent call — "thought → tool → observation → rethink" — runs until it closes out. Here we:
 * - add each hop's usage to the token tally, writing live speed and live usage back to their
 *   respective session slots;
 * - push stream chunks into parts and update the streaming slot; milestone events trigger an
 *   immediate persist (scheduleFlush).
 *
 * Closeout (persist, clear slots, dequeue work, apply compression) is not here — that is turnClose's job.
 */

import type { Dispatch, SetStateAction } from 'react'
import { runAgent, type AgentInjection } from '../../agent/runtime'
import type { resolveGlobal } from '../../ai/settings'
import type { AgentEvent, AgentPart, Conversation, MessageUsage } from '../../agent/types'
import type { AgentRunTarget } from '../agent/sandboxOps'
import { applyEvent, applyEventBatch } from '../agent/events'
import { toChatHistory } from '../agent/history'
import { loadImagesById, loadImagesFor } from '../images'
import { handoffPendingFor, userControlFor } from '../web/browserControl'
import { interactivePendingFor } from '../interactive/runtime'
import type { StreamingSlot } from './slots'
import { createStreamingPublisher } from './streamingPublisher'

/** This turn's token tally (tutor turn and free chat share the same shape): cumulative usage per hop plus the last hop's instant speed */
export interface AgentTurnTally {
  context: number
  total: number
  output: number
  read: number
  miss: number
  estimated: boolean
  turns: number
  tps: number
}

/**
 * The model loop for one tutor conversation turn (runAgent). The caller has already initialized
 * history, tools, and slots; this function only handles "send request → collect events → tally
 * → update streaming slot" until the turn closes naturally or is aborted (abort throws as an
 * exception; closeout persistence is handled by the caller's finally).
 */
export async function runTurnLoop(io: {
  global: ReturnType<typeof resolveGlobal>
  /** Context window size: both the live usage ring and the closeout tally need it */
  window: number
  /** System prompt (the copy frozen into the conversation, see assembleTurnEntry) */
  teacherSystem: string
  history: Conversation
  tools: Parameters<typeof runAgent>[0]['tools']
  ctrl: AbortController
  parts: AgentPart[]
  tally: AgentTurnTally
  convKey: string
  /** Stable gateway cache session for this role conversation (see ai/cacheSession) */
  cacheSession: string
  target: AgentRunTarget
  assistantId: string
  setStreaming: Dispatch<SetStateAction<Record<string, StreamingSlot>>>
  setTps: Dispatch<SetStateAction<Record<string, number>>>
  setLiveUsage: Dispatch<SetStateAction<Record<string, MessageUsage>>>
  scheduleFlush: (immediate: boolean) => void
  /**
   * Hop-boundary injection (see the intervention channel in agent/runtime): Work channel
   * replies go through here — while the role is running, a work host.send delivery / an Agent
   * channel message is inserted after the current turn's single loop finishes, then running
   * continues (the host persists mirror fragments synchronously in the callback, see
   * learn/roleWork/dispatch and agent/history).
   */
  injections: () => Promise<AgentInjection | null>
}) {
  const {
    global,
    window,
    teacherSystem,
    history,
    tools,
    ctrl,
    parts,
    tally,
    convKey,
    cacheSession,
    target,
    assistantId,
    setStreaming,
    setTps,
    setLiveUsage,
    scheduleFlush,
    injections,
  } = io
  const pendingDeltas: AgentEvent[] = []
  const flushPendingDeltas = () => {
    if (!pendingDeltas.length) return
    applyEventBatch(parts, pendingDeltas)
    pendingDeltas.length = 0
  }
  const streamingPublisher = createStreamingPublisher(() => {
    flushPendingDeltas()
    setStreaming((prev) => ({
      ...prev,
      [convKey]: {
        conversationId: convKey,
        messageId: assistantId,
        parts: [...parts],
      },
    }))
  })
  try {
    await runAgent({
      provider: global.provider,
      model: global.model,
      cacheSession,
      // The workflow turn's effort tier is parsed and passed in by the trigger per the tri-state config; chat turns use the global slider
      reasoningEffort: global.effort,
      /**
       * The system prompt uses the copy frozen into the conversation (see the freezing logic
       * above): it describes only the goal, not the current node, and stays byte-identical when
       * switching nodes (prefix cache is not invalidated wholesale). Node background is no
       * longer injected with the message; the model looks it up on demand via api.node.list /
       * the node object's content. Once frozen, the system segment stays byte-stable for the
       * lifetime of the conversation — mid-flight setting changes do not break the in-progress
       * conversation prefix.
       */
      system: teacherSystem,
      /**
       * Images in history must be read back into memory first: what persists is only a
       * reference (see MessageImage in agent/types), bytes live under {goal}/images. The
       * caller may have already filtered some messages' images (role requests don't attach
       * user attachments); reading follows the filtered list here, so the filtered part is
       * not read back in.
       */
      messages: toChatHistory(
        history.messages,
        // Role requests don't attach user attachment image bytes: strip images from user
        // messages before loading, but keep tool-returned images (the one res.read looked
        // at), otherwise the role loses memory.
        await loadImagesFor(
          history.messages.map((m) => (m.role === 'user' && m.images?.length ? { ...m, images: [] } : m)),
        ),
        { summary: history.summary, omitUserAttachments: true },
      ),
      // Tool-attached images (res.read viewed an image) must also be read into bytes before attaching: same path as user-message images
      loadImages: loadImagesById,
      tools,
      ctx: { nodeId: target.nodeId, goalId: target.goalId },
      signal: ctrl.signal,
      /**
       * Dynamic prompt injection is retired (fully static prompts since 2026-11); the channel
       * now carries only **Work deliverables / Agent messages** (host.send / chat.send → role
       * running → hop-boundary injection, see learn/roleWork/dispatch); the host's callback
       * handles mirror persistence. The reply's prompt-module fragment shape and the
       * toChatHistory re-send logic are retained — old conversation history still holds such
       * fragments, and the restore convention is unchanged (see agent/history).
       */
      injections,
      /**
       * A browser handoff parks this run: the page is in the person's hands, so the loop stops before
       * the next hop instead of running on with nobody able to answer. Continue resumes it.
       */
      pauseRequested: () =>
        handoffPendingFor(target.conversationId) ||
        userControlFor(target.conversationId, target.goalId) ||
        interactivePendingFor(target.conversationId),
      onEvent: (e) => {
        if (e.type === 'text' || e.type === 'thinking') {
          pendingDeltas.push(e)
          scheduleFlush(false)
          streamingPublisher.schedule()
          return
        }
        if (e.type === 'usage') {
          tally.turns++
          tally.context = e.usage.input
          tally.total += e.usage.input
          tally.output += e.usage.output
          tally.read += e.usage.cacheRead
          tally.miss += Math.max(0, e.usage.input - e.usage.cacheRead)
          tally.estimated = tally.estimated || e.usage.estimated === true
          // Keep the last hop's value: the status bar wants "how fast it is emitting now", not the whole-run average
          if (e.usage.tps) {
            tally.tps = e.usage.tps
            setTps((prev) => ({ ...prev, [convKey]: e.usage.tps as number }))
          }
          // Live tally for the ring: recomputed after each hop (exactly the same shape as the turn-end persisted tally)
          setLiveUsage((prev) => ({
            ...prev,
            [convKey]: {
              contextTokens: tally.context,
              contextWindow: window,
              totalTokens: tally.total,
              outputTokens: tally.output,
              cacheReadTokens: tally.read,
              cacheMissTokens: tally.miss,
              estimated: tally.estimated,
              ...(tally.tps ? { tps: tally.tps } : {}),
            },
          }))
        } else if (e.type === 'pace') {
          // Live estimate during output: one per second, fills the number first, replaced by the precise value at the end
          setTps((prev) => ({ ...prev, [convKey]: e.tps }))
        }
        if (e.type !== 'usage' && e.type !== 'pace' && e.type !== 'done') flushPendingDeltas()
        applyEvent(parts, e)
        // Milestones persist immediately; stream content is throttled (see the flushTurn note)
        if (e.type === 'tool-call' || e.type === 'tool-result' || e.type === 'notice') scheduleFlush(true)
        // Usage / pace have their own slots and done changes no visible part. Avoid a
        // redundant streaming render for those events. Text is coalesced; milestones stay immediate.
        if (e.type !== 'usage' && e.type !== 'pace' && e.type !== 'done') {
          streamingPublisher.schedule(true)
        }
      },
    })
  } finally {
    streamingPublisher.flush()
    streamingPublisher.dispose()
  }
}

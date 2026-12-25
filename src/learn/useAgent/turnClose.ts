/**
 * **Turn close** for the useAgent mentor turn (moved verbatim out of useAgent.ts, the former
 * runTurnUnchecked finally): whether this turn finished, errored, or was aborted by the user,
 * the books are settled here —
 * - close persistence: the same id is replaced wholesale (carrying the token tally and delivery
 *   record) and the in-flight marker cleared;
 * - clear each slot: running / streaming / tps / liveUsage / pendingAsk take only the entry for
 *   this conversation;
 * - wf.invoke exit: the work the mentor handed to a workflow this turn starts here (a new turn);
 * - compaction application: the api.compact summary is recorded on the conversation first, and
 *   **here** earlier messages are marked inactive; if it did not compact, we then check whether
 *   an automatic compact is warranted (judged on the real usage reported last turn).
 */

import type { Dispatch, SetStateAction } from 'react'
import type { AgentPart, Conversation, ConversationMessage, MessageUsage } from '../../agent/types'
import type { AgentRunTarget } from '../agent/sandboxOps'
import type { AskFormPayload } from '../../agent/tools'
import { hasDelivery, mergeDelivery, type DeliveryRecord } from '../../agent/delivery'
import { t } from '../../i18n'
import { clearInFlightIfOwned, upsertAssistantInFlight } from '../agent/inflight'
import { conversationById } from '../v4/view'
import { activeMessages, applyCompaction, applySnapshotCompression, AUTO_COMPACT_THRESHOLD, compactLabel, shouldCompact } from '../compact'
import type { LearnStore } from '../types'
import type { AgentTurnTally } from './streamLoop'
import type { StreamingSlot } from './slots'

/**
 * Close this turn (the former runTurnUnchecked finally body). The caller has already detached
 * its own abort controller and persistence throttler; here we persist, clear slots, drain the
 * workflow, and compact.
 */
export function settleTurn(io: {
  convKey: string
  target: AgentRunTarget
  assistantId: string
  parts: AgentPart[]
  tally: AgentTurnTally
  window: number
  turnDelivery: DeliveryRecord
  /** Id of the last envelope successfully sent to the user channel this turn: on close the turn's delivery record is attached here (thinking exists, bubble does not) */
  lastUserMessageId?: string
  /** This turn itself is the compact turn ("compact context" workflow): no automatic compact triggers after it, see the runTurnUnchecked parameter notes */
  isCompactTurn: boolean
  /** Manual "compact" turn: the model's plain-text snapshot from this turn is turned directly into a summary, and all old messages go inactive */
  compressionMode: boolean
  persist: (next: Conversation) => void
  getLatest: () => LearnStore
  setRunning: Dispatch<SetStateAction<Record<string, true>>>
  setStreaming: Dispatch<SetStateAction<Record<string, StreamingSlot>>>
  setTps: Dispatch<SetStateAction<Record<string, number>>>
  setLiveUsage: Dispatch<SetStateAction<Record<string, MessageUsage>>>
  setPendingAsk: Dispatch<SetStateAction<Record<string, { id: string; form: AskFormPayload }>>>
  /** wf.invoke drain exit (see wfDrainRef notes in the hook) */
  wfDrainRef: { current: ((target: AgentRunTarget) => boolean) | null }
  /** Threshold-triggered automatic compact entry (see autoCompactRef notes in the hook); target = the turn just closed (a handoff session must compact itself) */
  autoCompactRef: { current: ((ratio: number, target?: AgentRunTarget) => void) | null }
  onNoticeRef: { current: ((message: string) => void) | undefined }
}) {
  const { convKey, target, assistantId, parts, tally, window, turnDelivery, lastUserMessageId, isCompactTurn, compressionMode, persist, getLatest, setRunning, setStreaming, setTps, setLiveUsage, setPendingAsk, wfDrainRef, autoCompactRef, onNoticeRef } = io
  /**
   * Close persistence: the same id is replaced wholesale (carrying the token tally) and the
   * in-flight marker cleared — load recovery no longer recognizes this entry afterward (a turn
   * where the user pressed stop also counts as a normal settle and is not mislabeled as
   * interrupted).
   * Persist before setStreaming(null): reversing the order leaves a frame where the message list
   * has no entry and the stream is gone too.
   */
  if (parts.length) {
    const stored = conversationById(getLatest(), target.conversationId)
    if (stored) {
      const assistantMsg: ConversationMessage = {
        id: assistantId,
        role: 'assistant',
        parts,
        ...(tally.turns
          ? {
              usage: {
                contextTokens: tally.context,
                contextWindow: window,
                totalTokens: tally.total,
                outputTokens: tally.output,
                cacheReadTokens: tally.read,
                cacheMissTokens: tally.miss,
                estimated: tally.estimated,
                ...(tally.tps ? { tps: tally.tps } : {}),
              },
            }
          : {}),
        // Only carry it when this turn registered a delivery: an empty record is not written to disk, so no empty component appears in the UI
        ...(hasDelivery(turnDelivery) ? { delivery: turnDelivery } : {}),
        ts: Date.now(),
      }
      /*
       * Bubble-side fallback: the model may have sent the final message before delivery.submit,
       * with no turn record at send time; a second batch of files may also be registered after
       * sending. On close, merge the turn record into the "last user-channel message": an existing
       * delivery (e.g. the work snapshot forwarded by deliveryFrom) is kept and deduplicated, not
       * overwritten.
       */
      const closeBase =
        lastUserMessageId && hasDelivery(turnDelivery)
          ? {
              ...stored,
              channels: (stored.channels ?? []).map((m) => {
                if (m.id !== lastUserMessageId) return m
                const merged: DeliveryRecord = {
                  files: m.delivery ? [...m.delivery.files] : [],
                  sources: m.delivery ? [...m.delivery.sources] : [],
                }
                mergeDelivery(merged, turnDelivery)
                return { ...m, delivery: merged }
              }),
            }
          : stored
      persist(upsertAssistantInFlight(closeBase, assistantMsg, true))
    }
  } else {
    // A stop during preparation or before the first model event leaves no assistant
    // parts to upsert. Clear only this turn's marker so the next launch won't recover
    // an empty response as an interrupted conversation.
    const stored = conversationById(getLatest(), target.conversationId)
    if (stored?.inflight?.messageId === assistantId) {
      persist(clearInFlightIfOwned(stored, assistantId))
    }
  }
  /*
   * Dynamic prompt injection (apiGroup / content-triggered turn-end persistence) is retired:
   * after the full static-prompt rollout in 2026-11, the procedures are present with the system
   * prompt on the first round, and workflow-triggered modules are injected at turn start (see
   * runTurnUnchecked in the hook).
   * Clear only this session: live slots of other concurrent mentors belong to each on their own.
   */
  setRunning((prev) => {
    if (!prev[convKey]) return prev
    const next = { ...prev }
    delete next[convKey]
    return next
  })
  setStreaming((prev) => {
    if (!(convKey in prev)) return prev
    const next = { ...prev }
    delete next[convKey]
    return next
  })
  setTps((prev) => {
    if (!(convKey in prev)) return prev
    const next = { ...prev }
    delete next[convKey]
    return next
  })
  setLiveUsage((prev) => {
    if (!(convKey in prev)) return prev
    const next = { ...prev }
    delete next[convKey]
    return next
  })
  // If the form is still attached (error path), close it too
  setPendingAsk((prev) => {
    if (!(convKey in prev)) return prev
    const next = { ...prev }
    delete next[convKey]
    return next
  })

  /*
   * Manual "compact" turn: the model outputs only one plain-text snapshot this turn (the tool
   * face was cleared at mount). Here the snapshot is turned directly into a summary, and all
   * messages including this turn's instruction / reply are marked inactive — after compacting,
   * the context holds only the system prompt + this snapshot.
   */
  const afterCompression = conversationById(getLatest(), target.conversationId)
  if (compressionMode) {
    const snapshot = parts
      .filter((part): part is Extract<AgentPart, { type: 'text' }> => part.type === 'text')
      .map((part) => part.text)
      .join('\n')
      .trim()
    const compressed = afterCompression ? applySnapshotCompression(afterCompression, snapshot) : null
    if (compressed?.summary) {
      persist(compressed)
      onNoticeRef.current?.(compactLabel(compressed.summary))
    } else {
      onNoticeRef.current?.(t('Compaction failed: the model did not return a long enough body snapshot; context is unchanged'))
    }
    return
  }
  /*
   * wf.invoke exit (see WorkflowOps.invoke): the mentor handed work to a workflow this turn; from
   * this moment on, the workflow's instruction must enter the context as a user message, but the
   * previous turn was still running, and inserting a user message under a running loop is not
   * allowed. `drained` also blocks the opportunistic automatic compact: both need a fresh turn,
   * and doing them together only makes them queue on each other (compaction would also deactivate
   * the just-queued instruction).
   */
  const drained = wfDrainRef.current?.(target) ?? false
  /*
   * This loop's turn ends — compaction is applied **here**.
   *
   * api.compact may be called halfway through a run, but pulling the context out from under a
   * running loop is not allowed (the next hop request still holds it). So the summary is recorded
   * on the conversation first (pending), and only here are earlier messages all marked inactive:
   * afterward only the summary + later new messages enter the context. This turn's own messages
   * (the hidden instruction, the tool call that wrote the summary, the closing line) go inactive
   * too — "leaving not one original message" is the definition of compaction; otherwise a chunk of
   * "I just wrote the summary" noise follows the summary.
   */
  const after = conversationById(getLatest(), target.conversationId)
  const applied = after ? applyCompaction(after) : null
  if (after && applied && applied.label) {
    persist(applied.conv)
    onNoticeRef.current?.(applied.label)
  } else if (after && !drained && autoCompactRef.current && !isCompactTurn) {
    /*
     * It did not compact; check whether an automatic compact is warranted: the judge is the
     * **context occupancy reported last turn** (how many tokens the server actually took), not an
     * estimate. A compact turn does not retrigger itself (it always produces an applied.label), so
     * there is no self-activation.
     */
    const ratio = window ? tally.context / window : 0
    if (shouldCompact(activeMessages(after.messages).length, ratio, AUTO_COMPACT_THRESHOLD)) {
      autoCompactRef.current(ratio, target)
    }
  }
}

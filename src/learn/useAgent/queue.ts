/**
 * useAgent's **wait queue mechanism** (moved verbatim from useAgent.ts): messages the user sends
 * while the tutor is running are queued here per session (key = conversationId; queue body in
 * learn/agentQueue); once the current turn closes out, drainQueueRef sends the next one. The
 * three paths — enqueue / withdraw / send now — all live here, and they recognize only convId,
 * not 'which tab is in front': after keepalive, the background tab's queue should still be its
 * own conversation's.
 *
 * The close-out point drainQueueRef is still declared by the hook body before runTurn (runTurn's
 * finally calls it); this file only attaches the dispatch logic to it in an effect.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChannelStamp, MessageQuote, PendingFile, PendingImage } from '../../agent/types'
import type { AgentRunTarget } from '../agent/sandboxOps'
import type { PromptModule } from '../ai/promptModules'
import { hasApiKey, loadAiSettings } from '../../ai/settings'
import { releasePending } from '../images'
import {
  dropQueued as dropQueuedItem,
  enqueueQueued,
  queueOf,
  takeQueued,
  type QueuedMessage,
  type Queues,
} from '../agentQueue'

/**
 * The wait queue's state, ref, and all dispatch actions. runTurn / stop are passed in by the
 * hook body (declaration order settled there); other criteria and discipline are in each entry's
 * comment.
 */
export function useAgentQueue(deps: {
  /** Per-session turn chain (see hook's runTurn): the drain's 'any turns left' check and the 'send now' stop both look at it */
  turnChainRef: { current: Map<string, Promise<void>> }
  onNeedKeyRef: { current: () => void }
  /** Close-out point (see the hook's note): the ref that sends the queue head when a turn closes out */
  drainQueueRef: { current: (convId: string) => void }
  runTurn: (
    target: AgentRunTarget,
    text: string,
    hidden?: boolean,
    context?: string,
    quote?: MessageQuote,
    pending?: PendingImage[],
    files?: PendingFile[],
    mark?: string,
    isCompactTurn?: boolean,
    modules?: PromptModule[],
    wfParams?: Record<string, string | number>,
    channel?: ChannelStamp,
  ) => Promise<void>
  stop: (convId?: string) => void
}) {
  const { turnChainRef, onNeedKeyRef, drainQueueRef, runTurn, stop } = deps
  /**
   * Wait queue (key = conversationId, see learn/agentQueue): messages the user sends while the
   * tutor is running queue here; once the current turn closes out, the next one is sent.
   *
   * Why the queue lives here rather than in the input panel: it is a **conversation property**, not
   * the panel's. Close and reopen the tab, switch to another node and back; the panel remounts,
   * but the queued messages should not vanish with it (the user already sent them). Besides,
   * 'when to send the next' can only be seen accurately here: a turn's close-out point is in this
   * file (runTurn's finally), while the host side sees only 'running changed or not', which lags
   * the real close-out by a beat and misses internal handoffs like workflow queueing.
   *
   * State and ref each have a copy: rendering reads state, dispatch paths (close-out callback,
   * send now) read ref — setState is async, and at close-out moment the read would be the old
   * queue. The two copies always move together (see writeQueue).
   */
  const [queues, setQueues] = useState<Queues>({})
  const queuesRef = useRef<Queues>({})
  /**
   * Advance the queue one step (send the queue head). It hangs on the ref because it is called by
   * the **close-out point**, and those two close-out points (runTurn's finally) are defined before
   * it yet unreachable in dependencies — refreshed once per render (same pattern as
   * autoCompactRef).
   */
  const writeQueue = useCallback((convId: string, update: (cur: QueuedMessage[]) => QueuedMessage[]) => {
    const next = update(queuesRef.current[convId] ?? [])
    const map = { ...queuesRef.current }
    if (next.length) map[convId] = next
    else delete map[convId]
    queuesRef.current = map
    setQueues(map)
  }, [])

  /**
   * Actually send one queued message: go through runTurn, carrying the goal recorded when it was
   * enqueued — whichever goal / node he was under at that moment, send to that goal / node.
   *
   * Attachments **hand off** at this moment: this turn's transfer reads the File originals, and
   * preview URLs can be placed right away (same timing as the 'send directly' path); not placing
   * one leaks a memory per image sent.
   */
  const dispatchQueued = useCallback(
    (m: QueuedMessage) => {
      releasePending(m.images)
      if (!m.target) return
      void runTurn(m.target, m.text, false, undefined, undefined, m.images, m.files, undefined, false, undefined, undefined, m.channel)
    },
    [runTurn],
  )

  /**
   * Advance the queue one step: send the queue head.
   *
   * This is the **only dispatch entry**; three callers knock on it: at a turn close-out
   * (runTurn's finally), when the user just enqueued one (if this turn has actually closed out
   * already, no need to wait for the next close-out), and on 'send now'. The only criterion is
   * 'any turns left on the chain' — if so, do nothing; that turn will reach its own finally.
   */
  useEffect(() => {
    drainQueueRef.current = (convId: string) => {
      // A turn is still running (or queued on the chain): it knocks again on close-out; do not race here
      if (turnChainRef.current.has(convId)) return
      const head = queueOf(queuesRef.current, convId)[0]
      if (!head) return
      /*
       * Without a Key configured, leave it alone for now: sending would only yield a 'please fill in
       * the Key first', and this message would disappear from the queue — the text the user wrote
       * must not be swallowed like that. It stays in the queue and goes through on the next close-out
       * after they configure the Key.
       */
      if (!hasApiKey(loadAiSettings())) {
        onNeedKeyRef.current()
        return
      }
      writeQueue(convId, (cur) => dropQueuedItem(cur, head.id))
      dispatchQueued(head)
    }
  })

  /**
   * Enqueue one message at the tail (the host calls it when 'the tutor is running, or there are
   * still people queued', see shouldEnqueue in learn/agentQueue). Right after enqueue, try
   * advancing one step: the user just clicked stop and sent another; the chain is already empty
   * then, and without this step you wait dryly until the next turn close-out — which may never
   * come.
   */
  const enqueueMessage = useCallback(
    (item: Omit<QueuedMessage, 'id' | 'at'>) => {
      const m: QueuedMessage = { ...item, id: crypto.randomUUID(), at: Date.now() }
      writeQueue(m.conversationId, (cur) => enqueueQueued(cur, m))
      drainQueueRef.current(m.conversationId)
    },
    // drainQueueRef is a cross-render stable ref (useRef in the hook body): listing it in dependencies does not change memoization
    [writeQueue, drainQueueRef],
  )

  /** Withdraw one: it has not started running, so removing it is clean — attachments are released too (that image is never needed again) */
  const dropQueuedMessage = useCallback(
    (convId: string, id: string) => {
      const item = queueOf(queuesRef.current, convId).find((m) => m.id === id)
      if (!item) return
      releasePending(item.images)
      writeQueue(convId, (cur) => dropQueuedItem(cur, id))
    },
    [writeQueue],
  )

  /**
   * Send one now: no waiting, this one goes first.
   *
   * If the current turn is still running, **stop it first** — the user clicked 'now', and one Agent
   * turn is a full model loop; squeezing one in mid-way makes that turn's actually sent context
   * self-contradictory. After stopping, the message joins the chain: it does not run parallel with
   * the just-aborted turn, but waits for it to really close out (a matter of milliseconds;
   * abort takes effect immediately), so the context stays clean. The rest of the queue stays as-is
   * and continues after this one.
   */
  const sendQueuedNow = useCallback(
    (convId: string, id: string) => {
      const { item, rest } = takeQueued(queueOf(queuesRef.current, convId), id)
      if (!item) return
      writeQueue(convId, () => rest)
      if (turnChainRef.current.has(convId)) stop(convId)
      dispatchQueued(item)
    },
    // turnChainRef is a cross-render stable ref: listing it in dependencies does not change memoization
    [writeQueue, stop, dispatchQueued, turnChainRef],
  )

  return { queues, enqueueMessage, dropQueuedMessage, sendQueuedNow }
}

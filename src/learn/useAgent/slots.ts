/**
 * State landing point for useAgent's 'conversation slots' (moved verbatim out of
 * useAgent.ts): all state and conversation-level refs split **by conversationId**
 * are declared here; the useAgent body (hook.ts) destructures and consumes them in
 * one pass.
 *
 * Why split by conversation: after the agent bar became tabbed, several tutors can
 * each run their own at the same time — whose stream, who is running, who has a form
 * pending, who has a live ledger accumulate, each stays separate. The UI reads the one
 * for 'the current one', while the tab close guard reads the whole table ('tutor is
 * running' and 'who is being viewed now' are two different judgments).
 */

import { useRef, useState } from 'react'
import type { AgentPart, MessageUsage } from '../../agent/types'
import type { AskFormPayload } from '../../agent/tools'
import type { WorkManager } from '../../agent/work/manager'
import type { WorkRunSlot } from './session'

/** One streaming slot: the conversation this reply belongs to, the reply's fixed id, and accumulated fragments */
export type StreamingSlot = {
  conversationId: string
  messageId: string
  parts: AgentPart[]
}

/** Declare all of useAgent's 'conversation slot' state and refs (six slot tables + sub-agent live slots + conversation-level refs) */
export function useAgentSlots() {
  const [streaming, setStreaming] = useState<Record<string, StreamingSlot>>({})
  /**
   * In-flight turns recorded **by conversation** (after the agent bar became tabbed,
   * several tutors can each run their own; key = conversationId). The UI reads the
   * current conversation's copy, the tab close guard reads the whole table — 'tutor is
   * running' and 'who is being viewed now' are two different judgments.
   */
  const [running, setRunning] = useState<Record<string, true>>({})
  /** One abort per conversation: the stop button only stops the current conversation, other tutors are unaffected */
  const abortMapRef = useRef(new Map<string, AbortController>())
  /** Serialize turns of the same conversation (see runTurn notes): conversationId -> end promise of the in-flight turn */
  const turnChainRef = useRef(new Map<string, Promise<void>>())
  /**
   * Queue for wf.invoke (key = conversationId): when the tutor hands work to a
   * workflow within a turn it queues here first, and the host starts it only after
   * this turn closes (see WorkflowOps.invoke and wfDrainRef). Several tutors each run
   * their own; work handed off belongs to that tutor's turn.
   */
  const pendingWfRef = useRef(new Map<string, Array<{ id: string; params?: Record<string, string | number> }>>())
  /** How many workflows have been chained to trigger on this conversation (see MAX_WF_CHAIN); resets to zero once the chain breaks */
  const wfChainRef = useRef(new Map<string, number>())
  /**
   * Pending answer forms for api.ask are **per conversation** (the form card renders
   * only above the input box of the conversation that initiated it), along with its
   * 'collector'. ask blocks waiting inside tool execution; the form submit / cancel /
   * stop-button paths must all be able to wake it (see assembly in runTurn); the
   * collector claims by form id — under concurrency several tutors each ask their own,
   * and the submission must land in the hands of the one who asked.
   */
  const [pendingAsk, setPendingAsk] = useState<Record<string, { id: string; form: AskFormPayload }>>({})
  const askWaitersRef = useRef(new Map<string, (value: unknown) => void>())
  /**
   * Whether the user expanded / operated on a given ask. Hovering to read the question
   * counts as 'opened' — the cancel receipt must tell the model whether it was
   * 'closed without even looking' or 'canceled after reading'; what to say differs
   * between the two.
   */
  const askExpandedRef = useRef(new Set<string>())
  /**
   * Measured output speed of the most recent hop (tok/s, see ChatUsage.tps). Reset at
   * turn start; updated whenever a hop's usage carries it — the input-area status bar
   * reads it (after completion it falls back to the existing value in the message).
   */
  const [tps, setTps] = useState<Record<string, number>>({})
  /**
   * The ledger **so far** for the turn currently running (recomputed on each usage
   * hop), split by conversation. The input-area context-usage ring wants 'how much is
   * used at the end of the current hop', not the copy persisted into the conversation
   * after the whole turn — in one turn the model goes back and forth several hops,
   * input grows each hop, and waiting until turn end to update the ring misses the
   * whole journey. Cleared with persistence at turn end (the ring falls back to the
   * persisted copy).
   */
  const [liveUsage, setLiveUsage] = useState<Record<string, MessageUsage>>({})
  /**
   * Work conversations live on Conversation.works and persist with chat.json (lifetime
   * = this role conversation). What stays in memory only: concurrently running work
   * live streaming, and one work manager per role conversation.
   */
  const [workRuns, setWorkRuns] = useState<WorkRunSlot[]>([])
  const workManagersRef = useRef(new Map<string, WorkManager>())

  return {
    streaming,
    setStreaming,
    running,
    setRunning,
    abortMapRef,
    turnChainRef,
    pendingWfRef,
    wfChainRef,
    pendingAsk,
    setPendingAsk,
    askWaitersRef,
    askExpandedRef,
    tps,
    setTps,
    liveUsage,
    setLiveUsage,
    workRuns,
    setWorkRuns,
    workManagersRef,
  }
}

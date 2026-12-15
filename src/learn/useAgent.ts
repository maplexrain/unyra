/**
 * useAgent's entry facade: the giant hook that used to live here (six-slot session state machine +
 * streaming loop + tool dispatch) has been split by responsibility into the useAgent/ directory:
 * - hook.ts          the useAgent body (send / stop / workflows / manual and auto compaction / ask
 *   form and live account)
 * - slots.ts         per-slot session state (streaming / running / pendingAsk / tps / liveUsage /
 *   work live slots)
 * - agentPrompt.ts   one-turn entry assembly (user message + persona / format / persona re-injection)
 * - toolRig.ts       tool assembly (sandbox base, wf.invoke queueing, work manager, MCP, ask,
 *   delivery registration, ...)
 * - streamLoop.ts    streaming loop (runAgent call, token accounting, cache sentinel, streaming slot
 *   updates)
 * - turnClose.ts     turn close-out (persist, clear slots, workflow dequeue, apply compaction)
 * - freeTurn.ts      one free-chat turn
 * - queue.ts         wait queue (enqueue / withdraw / send now / close-out dispatch)
 *
 * These lines guarantee an unchanged entry: these symbols were already exported from this file
 * (paths and names untouched); after the implementation moved out, they are re-exported verbatim
 * here — LearnWorkspace and the scripts/tests probes still import from './learn/useAgent' with no
 * changes.
 */

export { toChatHistory } from './agent/history'
export { loadAttachTexts } from './agent/transfer'
export { learnSandboxOps } from './agent/sandboxOps'
export type { AgentRunTarget, AgentUiDeps } from './agent/sandboxOps'
export { useAgent } from './useAgent/hook'

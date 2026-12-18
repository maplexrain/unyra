/**
 * Mirror of the in-memory agent runtime slots (running / streaming) for non-React consumers such
 * as the mobile LAN chat bridge. Written from useAgent via a tiny effect; readers pull snapshots.
 */
import type { AgentPart } from '../../agent/types'

export interface MobileStreamingSlot {
  messageId?: string
  parts: AgentPart[]
}

export interface MobileAgentRuntimeSnapshot {
  running: Record<string, boolean>
  streams: Record<string, MobileStreamingSlot>
}

let snapshot: MobileAgentRuntimeSnapshot = { running: {}, streams: {} }
const listeners = new Set<() => void>()

export function setMobileAgentRuntime(next: { running: Record<string, true>; streams: Record<string, unknown> } | null): void {
  snapshot = next
    ? {
        running: next.running,
        streams: next.streams as Record<string, MobileStreamingSlot>,
      }
    : { running: {}, streams: {} }
  for (const cb of [...listeners]) {
    try {
      cb()
    } catch {}
  }
}

export function getMobileAgentRuntime(): MobileAgentRuntimeSnapshot {
  return snapshot
}

export function subscribeMobileAgentRuntime(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

export function isConversationRunning(conversationId: string): boolean {
  return Boolean(snapshot.running[conversationId])
}

export interface MobileAskController {
  has(askId: string): boolean
  submit(askId: string, answers: unknown): void
  cancel(askId: string): void
}

const askControllers = new Set<MobileAskController>()

/**
 * Direct ask-waiter registry owned by the agent tool runtime itself. Mobile answers resolve the
 * exact waiter that blocked `api.ask` without relying on any React effect having registered a
 * controller first, so a form can never stay pending until its timeout while the phone already
 * submitted an answer.
 */
type MobileAskWaiter = (value: unknown) => void
const directAskWaiters = new Map<string, MobileAskWaiter>()

export function registerMobileAskWaiter(askId: string, waiter: MobileAskWaiter): () => void {
  directAskWaiters.set(askId, waiter)
  return () => {
    if (directAskWaiters.get(askId) === waiter) directAskWaiters.delete(askId)
  }
}

export function registerMobileAskController(controller: MobileAskController): () => void {
  askControllers.add(controller)
  return () => {
    askControllers.delete(controller)
  }
}

/** Route an ask answer from the phone to whichever waiter currently owns that ask id. */
export function submitMobileAsk(askId: string, answers: unknown): boolean {
  const direct = directAskWaiters.get(askId)
  if (direct) {
    direct({ ok: true, cancelled: false, answers })
    return true
  }
  for (const controller of askControllers) {
    if (controller.has(askId)) {
      controller.submit(askId, answers)
      return true
    }
  }
  return false
}

export function cancelMobileAsk(askId: string): boolean {
  const direct = directAskWaiters.get(askId)
  if (direct) {
    direct({
      ok: true,
      cancelled: true,
      answers: [],
      note: 'The user cancelled the form on mobile and gave no answers. Do not assume their preferences or answers.',
    })
    return true
  }
  for (const controller of askControllers) {
    if (controller.has(askId)) {
      controller.cancel(askId)
      return true
    }
  }
  return false
}
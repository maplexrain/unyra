import type { Dispatch, SetStateAction } from 'react'
import type { AgentEvent, AgentPart } from '../../agent/types'
import { applyEvent, applyEventBatch } from '../agent/events'

export interface WorkRunSlot {
  conversationId: string
  workId: string
  runId: string
  /** Timestamp of the first event, also used by the live message row. */
  ts: number
  parts: AgentPart[]
}

interface PendingWorkRun extends Omit<WorkRunSlot, 'parts'> {
  events: AgentEvent[]
}

export const WORK_EVENT_PUBLISH_INTERVAL_MS = 32

/** Batch transient Work stream snapshots while keeping meaningful events immediate. */
export function createWorkEventPublisher(
  setWorkRuns: Dispatch<SetStateAction<WorkRunSlot[]>>,
  intervalMs = WORK_EVENT_PUBLISH_INTERVAL_MS,
) {
  const pending = new Map<string, PendingWorkRun>()
  let timer: ReturnType<typeof setTimeout> | null = null

  const clearTimerIfIdle = () => {
    if (pending.size || timer === null) return
    clearTimeout(timer)
    timer = null
  }

  const applyPending = (prev: WorkRunSlot[], batches: PendingWorkRun[]) => {
    const byRunId = new Map(batches.map((batch) => [batch.runId, batch]))
    let changed = false
    const next = prev.map((slot) => {
      const batch = byRunId.get(slot.runId)
      if (!batch) return slot
      changed = true
      const parts = [...slot.parts]
      applyEventBatch(parts, batch.events)
      return { ...slot, parts }
    })

    for (const batch of batches) {
      if (prev.some((slot) => slot.runId === batch.runId)) continue
      const parts: AgentPart[] = []
      applyEventBatch(parts, batch.events)
      next.push({
        conversationId: batch.conversationId,
        workId: batch.workId,
        runId: batch.runId,
        ts: batch.ts,
        parts,
      })
      changed = true
    }
    return changed ? next : prev
  }

  const takePending = (runId?: string) => {
    const batches: PendingWorkRun[] = []
    if (runId !== undefined) {
      const batch = pending.get(runId)
      if (batch) {
        batches.push(batch)
        pending.delete(runId)
      }
    } else {
      batches.push(...pending.values())
      pending.clear()
    }
    clearTimerIfIdle()
    return batches
  }

  const flush = (runId?: string) => {
    const batches = takePending(runId)
    if (batches.length) setWorkRuns((prev) => applyPending(prev, batches))
  }

  const schedule = () => {
    if (timer !== null) return
    timer = setTimeout(() => {
      timer = null
      flush()
    }, intervalMs)
  }

  return {
    onEvent(conversationId: string, workId: string, runId: string, event: AgentEvent) {
      if (event.type === 'usage' || event.type === 'pace' || event.type === 'done') return
      let batch = pending.get(runId)
      if (!batch) {
        batch = { conversationId, workId, runId, ts: Date.now(), events: [] }
        pending.set(runId, batch)
      }
      batch.events.push(event)
      if (event.type === 'text' || event.type === 'thinking') schedule()
      else flush(runId)
    },
    finishRun(runId: string) {
      takePending(runId)
      setWorkRuns((prev) => {
        const next = prev.filter((slot) => slot.runId !== runId)
        return next.length === prev.length ? prev : next
      })
    },
  }
}

/** Apply one event to a Work slot; useful for deterministic state-level tests. */
export function workEventSlot(
  prev: WorkRunSlot[],
  conversationId: string,
  workId: string,
  runId: string,
  event: AgentEvent,
): WorkRunSlot[] {
  const cur = prev.find((slot) => slot.runId === runId)
  const parts = cur ? [...cur.parts] : []
  applyEvent(parts, event)
  return cur
    ? prev.map((slot) => (slot.runId === runId ? { ...slot, parts } : slot))
    : [...prev, { conversationId, workId, runId, ts: Date.now(), parts }]
}

/**
 * Work controls for useAgent: stop / pause / start / terminate-with-statement / delete a work
 * in the current or specified role conversation. Kept separate from hook.ts so work lifecycle
 * wiring does not add to turn scheduling complexity.
 */
import { useCallback } from 'react'
import type { WorkManager } from '../../agent/work/manager'
import type { LearnStore } from '../types'

export interface WorkControlsDeps {
  conversationId?: string | null
  getLatest: () => LearnStore
  abortMapRef: { current: Map<string, AbortController> }
  workManagersRef: { current: Map<string, WorkManager> }
}

export function useWorkControls({ conversationId, getLatest, abortMapRef, workManagersRef }: WorkControlsDeps) {
  const locateWork = useCallback(
    (workId: string, convId?: string) => {
      const id = convId ?? conversationId
      if (!id) return null
      const work = getLatest()
        .conversations.find((c) => c.id === id)
        ?.works?.sessions.find((w) => w.id === workId)
      if (!work) return null
      return { manager: workManagersRef.current.get(id), workId: work.id }
    },
    [conversationId, getLatest, workManagersRef],
  )

  const stop = useCallback(
    (convId?: string) => {
      const id = convId ?? conversationId
      if (!id) return
      abortMapRef.current.get(id)?.abort()
      workManagersRef.current.get(id)?.abortAll()
    },
    [conversationId, abortMapRef, workManagersRef],
  )

  /** Stop the round a work is currently running: recognizes only this work, leaves the role's dialogue alone. */
  const stopWork = useCallback(
    (workId: string, convId?: string) => {
      const target = locateWork(workId, convId)
      if (!target) return
      target.manager?.api.stop(target.workId)
    },
    [locateWork],
  )

  /** Pause a work's current round, keeping work, task, and history for a later start. */
  const pauseWork = useCallback(
    (workId: string, convId?: string) => {
      const id = convId ?? conversationId
      if (!id) return
      workManagersRef.current.get(id)?.pause(workId)
    },
    [conversationId, workManagersRef],
  )

  /** Continue the next round for a paused / stopped / idle work. */
  const startWork = useCallback(
    (workId: string, convId?: string) => {
      const id = convId ?? conversationId
      if (!id) return
      workManagersRef.current.get(id)?.start(workId)
    },
    [conversationId, workManagersRef],
  )

  /** UI "terminate and notify role": close the loop and send the termination statement to role. */
  const stopWorkWithStatement = useCallback(
    (workId: string, statement: string, convId?: string) => {
      const target = locateWork(workId, convId)
      if (!target) return
      target.manager?.stopWithStatement(target.workId, statement)
    },
    [locateWork],
  )

  /** Delete the work conversation: the manager stops the loop, then removes it from the ledger. */
  const deleteWork = useCallback(
    (workId: string, convId?: string) => {
      const target = locateWork(workId, convId)
      if (!target) return
      target.manager?.api.kill(target.workId)
    },
    [locateWork],
  )

  return { stop, stopWork, pauseWork, startWork, stopWorkWithStatement, deleteWork }
}
/**
 * Node-claim watchdog.
 *
 * A claim is a lease on edit ownership, but the agent may finish (or die) without releasing it.
 * This watcher looks for claims whose owner has **no running role turn and no running work** and
 * wakes that agent with an explicit reminder: the wake happened because the node was not released.
 *
 * It deliberately waits before the first wake: a system-dispatched claim is written immediately
 * before the dispatch message, and the turn needs a moment to appear in `runningByConversation`.
 */
import { useEffect, useRef } from 'react'
import type { AgentProfileId, AgentVoice } from '../agent/agentProfile'
import type { AgentRunTarget } from './agent/sandboxOps'
import type { LearnStore } from './types'
import { ensureRoleConversation } from './roleWork/roles'
import { t } from '../i18n'

/** Do not wake in the first minute: the dispatch turn may still be starting. */
const FIRST_WAKE_AFTER_MS = 70_000
/** One wake per node per three minutes; if the agent is still idle, it is genuinely stuck. */
const WAKE_COOLDOWN_MS = 180_000
const TICK_MS = 20_000

interface ClaimWatchAgent {
  runningByConversation: Record<string, boolean>
  /** A pending ask form means the role is waiting for the user, not stuck: do not turn that into a forced wake. */
  pendingAskByConv?: Record<string, unknown>
  send: (text: string, opts?: { target?: AgentRunTarget }) => void
}

export function useNodeClaimWatch(opts: {
  getLatest: () => LearnStore
  set: (next: LearnStore) => void
  agent: ClaimWatchAgent
  enabled: boolean
}): void {
  const agentRef = useRef(opts.agent)
  agentRef.current = opts.agent
  const getLatestRef = useRef(opts.getLatest)
  getLatestRef.current = opts.getLatest
  const setRef = useRef(opts.set)
  setRef.current = opts.set
  const lastWake = useRef(new Map<string, number>())

  useEffect(() => {
    if (!opts.enabled) return
    const tick = (): void => {
      const store = getLatestRef.current()
      const now = Date.now()
      for (const node of Object.values(store.nodes ?? {})) {
        const claim = node.claim
        if (!claim) continue
        if (now - claim.at < FIRST_WAKE_AFTER_MS) continue
        const last = lastWake.current.get(node.id) ?? 0
        if (now - last < WAKE_COOLDOWN_MS) continue

        const role = (claim.agentVoice ?? claim.agentId) as AgentProfileId
        let current = store
        let conv = current.conversations.find((c) => {
          if (c.goalId !== node.goalId) return false
          // External agents reuse the tutor voice, so agentId (when present) is the precise key;
          // matching by voice first would wake the built-in tutor instead of the external editor.
          if (c.agentId) return c.agentId === claim.agentId
          return (c.voice ?? 'tutor') === (claim.agentVoice ?? claim.agentId)
        })
        if (!conv) {
          const ensured = ensureRoleConversation(current, role, node.goalId)
          if (ensured.store !== current) {
            current = ensured.store
            setRef.current(current)
          }
          conv = current.conversations.find((c) => c.id === ensured.conversationId)
        }
        if (!conv) continue

        const roleRunning = !!agentRef.current.runningByConversation[conv.id]
        const waitingOnUser = !!agentRef.current.pendingAskByConv?.[conv.id]
        const workRunning = (conv.works?.sessions ?? []).some((w) => w.status === 'running')
        if (roleRunning || waitingOnUser || workRunning) {
          lastWake.current.delete(node.id)
          continue
        }

        lastWake.current.set(node.id, now)
        agentRef.current.send(
          t(
            'System wake-up: the node “{0}” you claimed is still not released, and this wake-up exists because of that unreleased node. Check whether you need to finish up and call api.node.release("{1}") now; if you still need to edit, release it when you finish.',
            node.title,
            node.id,
          ),
          {
            target: {
              goalId: node.goalId,
              nodeId: node.id,
              conversationId: conv.id,
              voice: (conv.voice ?? claim.agentVoice ?? claim.agentId) as AgentVoice,
            },
          },
        )
      }
    }
    const timer = window.setInterval(tick, TICK_MS)
    return () => window.clearInterval(timer)
  }, [opts.enabled])
}
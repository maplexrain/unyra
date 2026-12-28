/**
 * Target resolution for workflow triggers (separated from useAgent/actions so the dispatch
 * entry only deals with launch side effects: claim, relay, group announcement, wake).
 */
import type { AgentVoice } from '../../agent/agentProfile'
import type { AgentRunTarget } from '../agent/sandboxOps'
import type { LearnStore } from '../types'
import { conversationById, nodeById, resolveDisplayedConversation } from '../v4/view'
import { getAllNodes } from '../v4/selectors'
import { resolveRoleConversation, roleConversationId } from '../roleWork/roles'

export interface WorkflowTargetOptions {
  /** Which node this is aimed at (default = current node) */
  nodeId?: string
  /** Explicit target: used when the node was just created and hook state has not caught up */
  target?: AgentRunTarget
  /** Legacy role hint: lands on that role conversation before external dispatch overrides the carrier */
  voice?: AgentVoice
}

export function resolveWorkflowTarget(args: {
  store: LearnStore
  options?: WorkflowTargetOptions
  current: {
    goalId: string | null
    nodeId: string | null
    conversationId: string | null
  }
}): AgentRunTarget | null {
  const { store: s, options: opts, current } = args
  if (opts?.target) return opts.target
  const targetNodeId = opts?.nodeId ?? current.nodeId ?? s.activeNodeId ?? null
  const targetNode = targetNodeId ? nodeById(s, targetNodeId) : null
  const targetGoalId = targetNode?.goalId ?? current.goalId ?? s.activeGoalId ?? null
  const nid =
    (targetNode && targetNode.goalId === targetGoalId ? targetNode.id : null) ??
    (current.nodeId && nodeById(s, current.nodeId)?.goalId === targetGoalId ? current.nodeId : null) ??
    (s.goals.find((g) => g.id === targetGoalId)?.rootNodeId || getAllNodes(s).find((n) => n.goalId === targetGoalId)?.id || null)

  if (targetGoalId && opts?.voice && opts.voice !== 'tutor') {
    // Legacy caller specified a role: land on its conversation first as the base target; the
    // external trigger will then be overridden by the workflow dispatcher to the actual claimer.
    return {
      goalId: targetGoalId,
      nodeId: nid || null,
      conversationId: resolveRoleConversation(s, opts.voice, targetGoalId) ?? roleConversationId(targetGoalId, opts.voice),
      voice: opts.voice,
    }
  }
  if (!targetGoalId) return null
  // External triggers prefer the currently displayed context (the mentor conversation being interacted with)
  const convId =
    (current.conversationId && conversationById(s, current.conversationId)?.goalId === targetGoalId
      ? current.conversationId
      : null) ?? resolveDisplayedConversation(s, targetGoalId)
  if (!convId) return null
  return { goalId: targetGoalId, nodeId: nid || null, conversationId: convId }
}
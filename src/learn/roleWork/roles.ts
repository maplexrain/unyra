/**
 * Role session positioning: the `voice` field (default = tutor) decides 'which role this
 * conversation is'.
 *
 * After role-work, **one agent's role layer always has exactly one session**: under the same
 * goal, each role reuses the existing session (`Conversation.voice` decides); otherwise a
 * `cv:<role>:<goal>` session is persisted. Independent contexts for multiple works live in
 * Conversation.works, no separate role session is opened.
 */
import type { Conversation } from '../../agent/types'
import {
  AGENT_VOICES,
  LEGACY_VOICE_ALIAS,
  isRetiredVoiceConversation,
  type AgentProfileId,
  type AgentVoice,
} from '../../agent/agentProfile'
import { getExternalAgents } from '../../agent/externalAgentStore'
import type { LearnStore } from '../types'

function normalizeVoice(v: string | undefined): AgentProfileId | null {
  if (!v) return null
  if ((AGENT_VOICES as readonly string[]).includes(v)) return v as AgentVoice
  return LEGACY_VOICE_ALIAS[v] ?? null
}

const CV_VOICE_RE = /^(?:cv|dv):([a-z]+):/
/** Deterministic session id segment for external agents: `cv:<agent-id>:<goal-id>` (the agent id may contain Chinese / spaces) */
const CV_EXTERNAL_RE = /^(?:cv|dv):([^:]+):/

function externalAgentIdOfConversationId(id: string | undefined): AgentProfileId | null {
  const token = CV_EXTERNAL_RE.exec(id ?? '')?.[1]
  if (!token) return null
  return getExternalAgents().some((agent) => agent.id === token)
    ? (token as AgentProfileId)
    : null
}

/** Session role: external Agent entity first, then the voice field, then the deterministic id segment; default tutor */
export function roleOfConversation(conv: Conversation | undefined | null): AgentProfileId {
  if (conv?.agentId) return conv.agentId as AgentProfileId
  const byField = normalizeVoice(conv?.voice)
  if (byField) return byField
  /*
   * Older normalization missed agentId: after an external session restarts, only the
   * `cv:<external id>:<goal>` id remains. If it matches the current external directory, the
   * entity is recognized back; otherwise parse by the built-in segment, falling back to tutor.
   */
  const external = externalAgentIdOfConversationId(conv?.id)
  if (external) return external
  return normalizeVoice(CV_VOICE_RE.exec(conv?.id ?? '')?.[1]) ?? 'tutor'
}

/** A role's working session id under a goal (deterministic; the session record is persisted only on first-turn startup) */
export function roleConversationId(goalId: string, role: AgentProfileId): string {
  return 'cv:' + role + ':' + goalId
}

/** An existing session for a role under a goal (newest update first) */
export function roleConversationsOfGoal(store: LearnStore, goalId: string, role: AgentProfileId): Conversation[] {
  return store.conversations
    .filter((c) => c.goalId === goalId && !isRetiredVoiceConversation(c) && roleOfConversation(c) === role)
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || (b.createdAt ?? 0) - (a.createdAt ?? 0))
}

/** Resolve the role's session: existing newest -> its id; no delegating role -> deterministic id; no tutor -> null */
export function resolveRoleConversation(store: LearnStore, role: AgentProfileId, goalId: string | null | undefined): string | null {
  if (!goalId) return null
  const latest = roleConversationsOfGoal(store, goalId, role)[0]
  if (latest) return latest.id
  if (role === 'tutor') return null
  return roleConversationId(goalId, role)
}

/**
 * Guarantee exactly one session per role under a goal: reuse the newest if one exists (including
 * legacy random ids), otherwise persist the deterministic id. Every 'open / switch to role'
 * entry goes through here; no second session is created.
 */
export function ensureRoleConversation(
  store: LearnStore,
  role: AgentProfileId,
  goalId: string,
): { store: LearnStore; conversationId: string } {
  const existing = roleConversationsOfGoal(store, goalId, role)[0]
  if (existing) return { store, conversationId: existing.id }
  const id = roleConversationId(goalId, role)
  const now = Date.now()
  const external = !(AGENT_VOICES as readonly string[]).includes(role)
  const conv: Conversation = {
    id,
    goalId,
    voice: external ? 'tutor' : (role as AgentVoice),
    ...(external ? { agentId: role as unknown as string } : {}),
    messages: [],
    createdAt: now,
    updatedAt: now,
  }
  return { store: { ...store, conversations: [...store.conversations, conv] }, conversationId: id }
}

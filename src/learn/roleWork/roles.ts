/**
 * Agent conversation positioning.
 *
 * A conversation belongs to an Agent entity (`voice` / `agentId`) and optionally binds:
 * - `groupId`: the group chat it serves (unique per agentId + groupId);
 * - `goalId`: mirrored from the group when that group is bound to a goal.
 *
 * Unassociated direct chat has neither groupId nor goalId. Direct chat may explicitly switch to
 * any conversation owned by the same Agent, including group conversations; it never auto-selects
 * a group conversation just because it is the only one.
 */
import type { Conversation } from '../../agent/types'
import {
  AGENT_VOICES,
  LEGACY_VOICE_ALIAS,
  baseVoiceOfAgent,
  isRetiredVoiceConversation,
  type AgentProfile,
  type AgentProfileId,
  type AgentVoice,
} from '../../agent/agentProfile'
import { getExternalAgents } from '../../agent/externalAgentStore'
import type { LearnStore } from '../types'

function normalizeVoice(v: string | undefined): AgentProfileId | null {
  if (!v) return null
  if ((AGENT_VOICES as readonly string[]).includes(v)) return v as AgentVoice
  // Hidden creator conversations still belong to creator — never let the tutor fallback claim them.
  if (v === 'creator') return 'creator'
  return LEGACY_VOICE_ALIAS[v] ?? null
}

const CV_VOICE_RE = /^(?:cv|dv):([a-z]+):/
/** Deterministic session id segment for external agents: `cv:<agent-id>:<group-or-goal-id>` */
const CV_EXTERNAL_RE = /^(?:cv|dv):([^:]+):/

function externalAgentIdOfConversationId(id: string | undefined): AgentProfileId | null {
  const token = CV_EXTERNAL_RE.exec(id ?? '')?.[1]
  if (!token) return null
  return getExternalAgents().some((agent) => agent.id === token)
    ? (token as AgentProfileId)
    : null
}

/** Turn runtime identity: external agents keep their own entity id and speak the base role's voice. */
export function turnIdentityOf(
  roleId: AgentProfileId,
  profile?: AgentProfile,
): { voice: AgentVoice; agentId?: string } {
  if ((AGENT_VOICES as readonly string[]).includes(roleId)) return { voice: roleId as AgentVoice }
  return { voice: baseVoiceOfAgent(roleId, profile), agentId: roleId as unknown as string }
}

/** Session role: external Agent entity first, then the voice field, then the deterministic id segment; default tutor */
export function roleOfConversation(conv: Conversation | undefined | null): AgentProfileId {
  if (conv?.agentId) return conv.agentId as AgentProfileId
  const byField = normalizeVoice(conv?.voice)
  if (byField) return byField
  const external = externalAgentIdOfConversationId(conv?.id)
  if (external) return external
  return normalizeVoice(CV_VOICE_RE.exec(conv?.id ?? '')?.[1]) ?? 'tutor'
}

/** Legacy helper: a role's deterministic group conversation id (goal-created groups use goal id as group id). */
export function roleConversationId(goalId: string, role: AgentProfileId): string {
  return groupConversationId(goalId, role)
}

/** Deterministic group-bound conversation id for one agent in one group. */
export function groupConversationId(groupId: string, agentId: AgentProfileId): string {
  return 'cv:' + agentId + ':' + groupId
}

function identityFields(agentId: AgentProfileId): Pick<Conversation, 'voice' | 'agentId'> {
  const external = !(AGENT_VOICES as readonly string[]).includes(agentId)
  return external
    ? { voice: 'tutor', agentId: agentId as unknown as string }
    : { voice: agentId as AgentVoice }
}

function byRecent(a: Conversation, b: Conversation): number {
  return (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || (b.createdAt ?? 0) - (a.createdAt ?? 0)
}

function uniqueConversationsById(list: Conversation[]): Conversation[] {
  const seen = new Set<string>()
  return list.filter((c) => {
    if (seen.has(c.id)) return false
    seen.add(c.id)
    return true
  })
}

/** All conversations owned by one Agent, newest first. */
export function agentConversations(store: LearnStore, agentId: AgentProfileId): Conversation[] {
  return uniqueConversationsById(
    store.conversations
      .filter((c) => !isRetiredVoiceConversation(c) && roleOfConversation(c) === agentId)
      .sort(byRecent),
  )
}

/** Existing sessions for a role under a goal (newest first). Kept for goal-scoped callers. */
export function roleConversationsOfGoal(store: LearnStore, goalId: string, role: AgentProfileId): Conversation[] {
  return uniqueConversationsById(
    store.conversations
      .filter((c) => c.goalId === goalId && !isRetiredVoiceConversation(c) && roleOfConversation(c) === role)
      .sort(byRecent),
  )
}

/** The unique group conversation for an agent in a group, if present. */
export function groupConversationForAgent(
  store: LearnStore,
  groupId: string,
  agentId: AgentProfileId,
): Conversation | undefined {
  return store.conversations.find(
    (c) =>
      !isRetiredVoiceConversation(c) &&
      roleOfConversation(c) === agentId &&
      (c.groupId === groupId || (!c.groupId && c.goalId === groupId)),
  )
}

/** Unassociated direct conversations of one Agent (no group, no goal), newest first. */
export function directConversationsOfAgent(store: LearnStore, agentId: AgentProfileId): Conversation[] {
  return agentConversations(store, agentId).filter((c) => !c.groupId && !c.goalId)
}

/** No messages, channels or works recorded yet (regardless of goal/group binding). */
export function isConversationEmpty(conv: Conversation): boolean {
  if ((conv.messages?.length ?? 0) > 0) return false
  if ((conv.channels?.length ?? 0) > 0) return false
  if ((conv.works?.sessions?.length ?? 0) > 0) return false
  return true
}

/** An unassociated direct conversation with no messages, channels or works yet. */
export function isEmptyDirectConversation(conv: Conversation): boolean {
  if (conv.groupId || conv.goalId) return false
  return isConversationEmpty(conv)
}

/** Existing empty direct conversation for one Agent (newest first), if any. */
export function findEmptyDirectConversation(
  store: LearnStore,
  agentId: AgentProfileId,
): Conversation | undefined {
  return directConversationsOfAgent(store, agentId).find(isEmptyDirectConversation)
}

/**
 * Ensure the group-bound conversation for an agent exists. Called when a group binds an agent.
 * Existing legacy conversations keyed only by goalId are claimed rather than duplicated.
 */
export function ensureGroupAgentConversation(
  store: LearnStore,
  input: { groupId: string; goalId?: string | null; agentId: AgentProfileId },
): { store: LearnStore; conversationId: string; conversation: Conversation; created: boolean } {
  const { groupId, agentId } = input
  const goalId = input.goalId ?? undefined
  const existing = groupConversationForAgent(store, groupId, agentId)
  if (existing) {
    const needsPatch =
      existing.groupId !== groupId ||
      (existing.goalId ?? undefined) !== goalId ||
      (existing.agentId === undefined && identityFields(agentId).agentId !== undefined)
    if (!needsPatch) return { store, conversationId: existing.id, conversation: existing, created: false }
    const patched: Conversation = {
      ...existing,
      groupId,
      ...(goalId ? { goalId } : { goalId: undefined }),
      ...identityFields(agentId),
    }
    return {
      store: { ...store, conversations: store.conversations.map((c) => (c.id === patched.id ? patched : c)) },
      conversationId: patched.id,
      conversation: patched,
      created: false,
    }
  }
  const id = groupConversationId(groupId, agentId)
  const now = Date.now()
  const conv: Conversation = {
    id,
    groupId,
    ...(goalId ? { goalId } : {}),
    ...identityFields(agentId),
    messages: [],
    createdAt: now,
    updatedAt: now,
  }
  return {
    store: { ...store, conversations: [...store.conversations, conv] },
    conversationId: id,
    conversation: conv,
    created: true,
  }
}

/** Always create a fresh unassociated direct conversation for an Agent. */
export function createDirectConversation(
  store: LearnStore,
  agentId: AgentProfileId,
  now: number = Date.now(),
): { store: LearnStore; conversationId: string; conversation: Conversation } {
  const conv: Conversation = {
    id: crypto.randomUUID(),
    ...identityFields(agentId),
    messages: [],
    createdAt: now,
    updatedAt: now,
  }
  return {
    store: { ...store, conversations: [...store.conversations, conv] },
    conversationId: conv.id,
    conversation: conv,
  }
}

/**
 * Default direct entry for an Agent: latest unassociated direct conversation, or a fresh one.
 * Never auto-selects a group-bound conversation (even when it is the Agent's only conversation).
 */
export function ensureDirectConversation(
  store: LearnStore,
  agentId: AgentProfileId,
): { store: LearnStore; conversationId: string; created: boolean } {
  const latest = directConversationsOfAgent(store, agentId)[0]
  if (latest) return { store, conversationId: latest.id, created: false }
  const made = createDirectConversation(store, agentId)
  return { store: made.store, conversationId: made.conversationId, created: true }
}

/**
 * Resolve the role's group session under a goal (legacy entry point): existing newest -> its id;
 * no delegating role -> deterministic id; no tutor -> null.
 */
export function resolveRoleConversation(store: LearnStore, role: AgentProfileId, goalId: string | null | undefined): string | null {
  if (!goalId) return null
  const latest = roleConversationsOfGoal(store, goalId, role)[0]
  if (latest) return latest.id
  if (role === 'tutor') return null
  return roleConversationId(goalId, role)
}

/**
 * Guarantee one group conversation per role under a goal/group: reuse the newest if one exists
 * (including legacy random ids), otherwise persist the deterministic id.
 */
export function ensureRoleConversation(
  store: LearnStore,
  role: AgentProfileId,
  goalId: string,
  groupId?: string,
): { store: LearnStore; conversationId: string } {
  const resolvedGroupId = groupId ?? goalId
  const ensured = ensureGroupAgentConversation(store, { groupId: resolvedGroupId, goalId, agentId: role })
  return { store: ensured.store, conversationId: ensured.conversationId }
}

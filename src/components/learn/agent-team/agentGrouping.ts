/**
 * User-defined agent groups in the agent roster.
 *
 * Three built-in sections are derived from existing data (independent group chats,
 * goal-bound group chats, agents). This module only stores extra agent groups and
 * which custom group each agent belongs to. An agent without a valid assignment
 * stays in the built-in "Agents" section.
 */
import type { AgentTeamMode } from './conversationList'

export const DEFAULT_AGENT_GROUP_ID = 'agents'

export interface AgentCustomGroup {
  id: string
  name: string
}

export interface AgentGroupingState {
  groups: AgentCustomGroup[]
  /** agentId → custom group id; absence means the built-in Agents section */
  assignments: Record<string, string>
}

const STORAGE_KEY = 'moji:agent-team:groups:v1'
let groupSeq = 0

export function emptyAgentGrouping(): AgentGroupingState {
  return { groups: [], assignments: {} }
}

export function loadAgentGrouping(): AgentGroupingState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return emptyAgentGrouping()
    const parsed = JSON.parse(raw) as Partial<AgentGroupingState> | null
    const groups: AgentCustomGroup[] = []
    const seen = new Set<string>()
    if (Array.isArray(parsed?.groups)) {
      for (const item of parsed.groups) {
        if (!item || typeof item.id !== 'string' || typeof item.name !== 'string') continue
        const id = item.id.trim()
        const name = item.name.trim()
        if (!id || !name || seen.has(id) || id === DEFAULT_AGENT_GROUP_ID) continue
        seen.add(id)
        groups.push({ id, name })
      }
    }
    const assignments: Record<string, string> = {}
    if (parsed?.assignments && typeof parsed.assignments === 'object') {
      for (const [agentId, groupId] of Object.entries(parsed.assignments)) {
        if (typeof groupId === 'string' && seen.has(groupId)) assignments[agentId] = groupId
      }
    }
    return { groups, assignments }
  } catch {
    return emptyAgentGrouping()
  }
}

export function saveAgentGrouping(state: AgentGroupingState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // ignore storage errors (quota / private mode)
  }
}

export function addAgentGroup(state: AgentGroupingState, rawName: string): AgentGroupingState {
  const name = rawName.trim()
  if (!name) return state
  const existing = state.groups.find((group) => group.name === name)
  if (existing) return state
  groupSeq += 1
  const id = `ag-${Date.now().toString(36)}-${groupSeq.toString(36)}`
  return { ...state, groups: [...state.groups, { id, name }] }
}

export function renameAgentGroup(
  state: AgentGroupingState,
  groupId: string,
  rawName: string,
): AgentGroupingState {
  const name = rawName.trim()
  if (!name) return state
  const target = state.groups.find((group) => group.id === groupId)
  if (!target || target.name === name) return state
  if (state.groups.some((group) => group.id !== groupId && group.name === name)) return state
  return {
    ...state,
    groups: state.groups.map((group) => (group.id === groupId ? { ...group, name } : group)),
  }
}

export function removeAgentGroup(state: AgentGroupingState, groupId: string): AgentGroupingState {
  if (!state.groups.some((group) => group.id === groupId)) return state
  const groups = state.groups.filter((group) => group.id !== groupId)
  const assignments = Object.fromEntries(
    Object.entries(state.assignments).filter(([, assignedGroupId]) => assignedGroupId !== groupId),
  )
  return { groups, assignments }
}

export function assignAgentToGroup(
  state: AgentGroupingState,
  agentId: AgentTeamMode | string,
  groupId: string,
): AgentGroupingState {
  const assignments = { ...state.assignments }
  if (!groupId || groupId === DEFAULT_AGENT_GROUP_ID || !state.groups.some((group) => group.id === groupId)) {
    delete assignments[agentId]
  } else {
    assignments[agentId] = groupId
  }
  return { ...state, assignments }
}

/** Effective custom group of an agent; invalid / missing assignments fall back to the built-in section. */
export function customGroupOfAgent(state: AgentGroupingState, agentId: string): string | null {
  const groupId = state.assignments[agentId]
  return groupId && state.groups.some((group) => group.id === groupId) ? groupId : null
}

/**
 * Workflow registry: **owned by the Agent entity, registered into the content dispatcher
 * after load**.
 *
 * - Built-in workflows are determined by the base role; their definitions live in built-in
 *   skills under the read-only `@unyra` virtual directory (`@unyra/skills/workflow-<id>/SKILL.md`
 *   frontmatter `agentWorkflow`) and are read-only here;
 * - User-added / modified workflows land directly in `AgentProfile.workflowDefs`, following
 *   the entity;
 * - There is no global definition table and no `workflowRefs` claim relationship;
 *   `workflowDispatcherIndex` registers each entity's held definitions into a "workflow id →
 *   owning Agent" lookup table.
 */
import { AGENT_ROLE_IDS, baseVoiceOfAgent, isBuiltinAgentId, type AgentProfile, type AgentProfileId } from '../agentProfile'
import { builtinAgentWorkflowsForVoice } from '../builtinSkills'
import {
  normalizeWorkflowDefinition,
  normalizeWorkflowDefinitions,
  type WorkflowDefinition,
} from './types'

/* ---------- workflows owned by the Agent entity ---------- */

/** The registry depends only on the profile table, avoiding pulling the whole AgentSettings in and forming a cycle */
export interface WorkflowSettingsLike {
  profiles?: Record<string, AgentProfile | undefined>
}

/**
 * One Agent's built-in workflow plane: determined by its base role (external agents reuse the
 * same one). Built-in definitions come from built-in skills in `@unyra`, are read-only, no
 * longer enter a global table, and need no claiming.
 */
export function builtinWorkflowsOfVoice(voice: AgentProfileId): WorkflowDefinition[] {
  return builtinAgentWorkflowsForVoice(voice)
    .map((w) => normalizeWorkflowDefinition(w))
    .filter((w): w is WorkflowDefinition => !!w)
}

/** All workflows currently held by (and indexable by the dispatcher for) one Agent: built-in + entity-owned */
export function workflowsOfAgent(settings: WorkflowSettingsLike, agentId: string): WorkflowDefinition[] {
  const profile = settings.profiles?.[agentId]
  const voice = baseVoiceOfAgent(agentId, profile)
  // External Agents start blank on creation: they do not inherit the base role's built-in workflows such as tutor, keeping only what they create themselves
  const builtin = !isBuiltinAgentId(agentId) ? [] : builtinWorkflowsOfVoice(voice)
  const own = normalizeWorkflowDefinitions(profile?.workflowDefs)
  const byId = new Map(builtin.map((w) => [w.id, w]))
  for (const def of own) byId.set(def.id, def)
  return [...byId.values()]
}

export function findWorkflowOfAgent(
  settings: WorkflowSettingsLike,
  agentId: string,
  id: string,
): WorkflowDefinition | null {
  const wanted = id.trim()
  if (!wanted) return null
  return workflowsOfAgent(settings, agentId).find((w) => w.id === wanted) ?? null
}

/** Entity-owned workflows (excluding the built-in plane), for the settings page to edit / delete */
export function ownWorkflowsOfAgent(settings: WorkflowSettingsLike, agentId: string): WorkflowDefinition[] {
  return normalizeWorkflowDefinitions(settings.profiles?.[agentId]?.workflowDefs)
}

/** Agent ids participating in the index: built-in roles first, external entities after by profile key */
export function registeredAgentIds(settings: WorkflowSettingsLike): string[] {
  const out: string[] = [...AGENT_ROLE_IDS]
  for (const id of Object.keys(settings.profiles ?? {})) {
    if (!out.includes(id)) out.push(id)
  }
  return out
}

export interface WorkflowIndexEntry {
  definition: WorkflowDefinition
  /** The Agent entity holding this workflow */
  agentId: string
}

/**
 * Content dispatcher's workflow index: workflows hang on Agent entities; after settings load,
 * they are registered per entity, building an "workflow → holder" lookup table by id. There
 * is no claiming and no global ownership: one id is held by the Agent registered first
 * (built-in role order comes first); later registrations do not overwrite already indexed
 * entries.
 */
const dispatcherIndexes = new WeakMap<object, Map<string, WorkflowIndexEntry>>()

export function workflowDispatcherIndex(settings: WorkflowSettingsLike): Map<string, WorkflowIndexEntry> {
  const cached = dispatcherIndexes.get(settings as object)
  if (cached) return cached
  const index = new Map<string, WorkflowIndexEntry>()
  for (const agentId of registeredAgentIds(settings)) {
    for (const definition of workflowsOfAgent(settings, agentId)) {
      if (!index.has(definition.id)) index.set(definition.id, { definition, agentId })
    }
  }
  dispatcherIndexes.set(settings as object, index)
  return index
}

/** External trigger finds the handling Agent by index; returns null when unregistered */
export function agentOwningWorkflow(settings: WorkflowSettingsLike, workflowId: string): string | null {
  const wanted = workflowId.trim()
  if (!wanted) return null
  return workflowDispatcherIndex(settings).get(wanted)?.agentId ?? null
}
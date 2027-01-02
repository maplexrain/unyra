/**
 * Leaf schema constants shared by profile normalization, settings and prompt-file storage.
 *
 * Kept in a dependency-free module so pure normalizers (agentConfig) do not create an import
 * cycle through agentProfile / settings.
 */

export type AgentProfileId = 'tutor' | 'examiner' | 'designer' | 'creator'

/** Team roles attached to the goal */
export type AgentVoice = AgentProfileId

/**
 * Temporary feature switch: the built-in AgentCreator role and `api.agent.create` stay
 * implemented, but are hidden from the active team/roster/group chat until opened again.
 */
export const AGENT_CREATOR_ENABLED = false

/** All roles attached to the goal (tutor first: legacy data with no voice field falls back to it) */
export const AGENT_VOICES: readonly AgentVoice[] = AGENT_CREATOR_ENABLED
  ? ['tutor', 'examiner', 'designer', 'creator']
  : ['tutor', 'examiner', 'designer']

/**
 * The full built-in team role list (after role-work, one role per conversation, may carry several
 * works as needed). Order serves runtime traversal only; UI order see
 * components/learn/agent-team/agentRoster.
 */
export const AGENT_ROLE_IDS: readonly AgentProfileId[] = AGENT_VOICES

/**
 * Legacy aliases of retired voices: legacy data still carries their traces (voice segment of
 * deterministic session ids, the role line in fixed prompts, an external agent's baseRole); on
 * load they map to the current voice that took over the duty.
 * - grader → examiner (the grading officer merged into the paper author)
 * - researcher / fixer → tutor (2026-12-04 research and repair functions merged into the tutor)
 */
export const LEGACY_VOICE_ALIAS: Readonly<Record<string, AgentVoice>> = {
  grader: 'examiner',
  researcher: 'tutor',
  fixer: 'tutor',
}

/**
 * Retired role ids that have no successor: the role was removed from the built-in team
 * (2026-12-28: dispatcher / AssistantTurtle removed). Legacy conversations of these voices are
 * dropped on load instead of falling back to tutor; legacy group messages keep their stored
 * `from.name`. The ids stay reserved so external agents cannot claim them.
 */
export const RETIRED_AGENT_VOICES: ReadonlySet<string> = new Set(['dispatcher'])

export function isBuiltinAgentId(id: string): id is AgentProfileId {
  return (AGENT_ROLE_IDS as readonly string[]).includes(id)
}

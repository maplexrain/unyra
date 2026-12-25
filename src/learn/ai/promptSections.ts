/**
 * Structured sections of the system prompt (Prompt Sections) and independent modules
 * for Common Prompts.
 *
 * Core design:
 * 1. Split the system prompt into mutually independent structured sections (index,
 *    title, category badge, color theme, content), while explicitly pulling out the
 *    'common base prompt for all / execution voices' (identity outline, team
 *    collaboration, sandbox execution constraints, compaction procedure) for UI display
 *    and independent reuse.
 * 2. **This is the single assembly source for the goal-bound role system prompt**: the
 *    runtime buildTeacherSystem / buildVoiceSystem reassemble the sections here with
 *    '\n\n', and the settings-page preview shows the same sections directly — preview
 *    and the prompt actually emitted no longer tell different stories.
 * 3. role order (finalized by the user): execution base (common prefix + fixed tool
 *    cheat sheet) -> role division (identity, dedicated division, delegable work
 *    capability) -> attached prompt. The role takes only 'communication + dispatch'
 *    information; layout, domain syntax, workflow procedure, and domain discipline all
 *    belong to work, assembled by `workSystem`.
 */

import { AGENT_VOICES, type AgentVoice } from '../../agent/agentProfile'
import { AGENT_COMMON_GUIDE } from './agentCommonGuide'
import { ALL_AGENTS_COMMON_PREFIX, roleCompactionBlockFor, SHARED_AGENT_PREFIX } from './agentSharedPrefix'
import { ROLE_TOOL_CAPABILITIES_GUIDE } from './apiPromptSections'
import { myCapabilitiesSectionFor } from './myCapabilities'
import { ROLE_COMPACTION_GUIDE, ROLE_CHANNEL_GUIDE, ROLE_WORK_GUIDE } from './roleWorkGuide'
import { voiceCopyOf } from './voiceCopy'
import { promptBlock, type PromptAssemblyOptions } from './promptFrames'
import type { AgentProfileId } from '../../agent/agentProfile'

/** Prompt-section color theme */
export type PromptSectionColor =
  | 'indigo'
  | 'blue'
  | 'emerald'
  | 'amber'
  | 'purple'
  | 'rose'
  | 'teal'
  | 'slate'

export interface PromptSection {
  id: string
  index: number
  title: string
  badge: string
  color: PromptSectionColor
  /** Whether it belongs to a common prompt shared by all or multiple voices */
  isCommon?: boolean
  /** The markdown prompt source text of this section */
  content: string
  /** Base section: always first in its layer; the user order cannot push it down */
  pinned?: boolean
}

/* =========================================================================
 * Common prompt components (exported independently)
 * ======================================================================== */

/** Common prompt: role-layer collaboration outline and three-channel discipline (owned by all roles) */
export const COMMON_TEAM_COLLABORATION_PROMPT = ROLE_WORK_GUIDE + '\n\n' + ROLE_CHANNEL_GUIDE

/** Common prompt: execution sandbox, gatekeeping, general discipline, and speaking style (owned by all execution voices) */
export const COMMON_EXECUTION_DISCIPLINE_PROMPT = AGENT_COMMON_GUIDE

/** Common prompt: session compaction procedure (owned by all execution voices) */
export const COMMON_COMPACT_WORKFLOW_PROMPT = ROLE_COMPACTION_GUIDE

/** Full universal shared prompt (starting block of every agent, no concrete identity) */
export const COMMON_ALL_AGENTS_PREFIX_PROMPT = ALL_AGENTS_COMMON_PREFIX

/** Full common base prefix for execution voices (i.e. SHARED_AGENT_PREFIX) */
export const COMMON_EXECUTION_PREFIX_PROMPT = SHARED_AGENT_PREFIX

/* =========================================================================
 * Common section builders
 * ======================================================================== */

/** Number uniformly and drop empty content (defensive: no empty shell left when a voice has no syntax section) */
function numbered(sections: PromptSection[]): PromptSection[] {
  return sections
    .filter((s) => s.content.trim().length > 0)
    .map((s, idx) => ({ ...s, index: idx + 1 }))
}

/** Reassemble sections back into the full system prompt (runtime build* and preview share the same convention) */
export function joinPromptSections(sections: PromptSection[]): string {
  return sections.map((s) => s.content).join('\n\n')
}

/**
 * The role layer's three sections: execution base (common prefix + fixed tool cheat
 * sheet, pinned first) -> capability self-description (pinned) -> role division
 * (positioning / division).
 *
 * Why the base is still first (cache priority): `SHARED_AGENT_PREFIX` is the
 * byte-identical prefix across the six voices; only when it sits at the front does
 * the cross-role prompt cache hit. Capability self-description is generated per role;
 * placing it ahead means starting a new prefix for every role, wiping the cache
 * benefit to zero. So it goes after the base but stays pinned (the user cannot disable
 * it).
 *
 * Why capability self-description is a separate section (execution spec 3.2,
 * 2026-12-02): the user's first message is often 'what can you do'. The capability
 * table is first-person, generated from the runtime's real capability plane; the role
 * need not look it up via api.help() first, nor answer 'I am just a dispatcher'. The
 * former `<delegated_capabilities>` (which only said what work has) is merged into
 * this table.
 */
function roleSections(voice: AgentVoice, opts?: PromptAssemblyOptions): PromptSection[] {
  const copy = voiceCopyOf(voice)
  const base = [SHARED_AGENT_PREFIX, promptBlock('tool_capabilities', ROLE_TOOL_CAPABILITIES_GUIDE)].join('\n\n')
  return [
    {
      id: `${voice}-base`,
      index: 0,
      title: 'Execution base',
      badge: 'Base',
      color: 'indigo',
      isCommon: true,
      pinned: true,
      content: base,
    },
    {
      id: `${voice}-capabilities`,
      index: 0,
      title: 'My capabilities',
      badge: 'Capability',
      color: 'teal',
      isCommon: false,
      pinned: true,
      content: promptBlock('my_capabilities', myCapabilitiesSectionFor(voice)),
    },
    {
      id: `${voice}-role`,
      index: 0,
      title: 'Role division',
      badge: 'Role',
      color: 'rose',
      content: [
        promptBlock('identity', copy.role.join('\n')),
        promptBlock('duties', copy.duty.join('\n')),
        // Turn-level compaction block sits at the very end (cache-friendly: static prefix unaffected)
        roleCompactionBlockFor(opts),
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
  ]
}

/* =========================================================================
 * Per-voice section builders
 * ======================================================================== */

/** Break down an execution voice's prompt sections (tutor and the five handler voices share the same skeleton) */
function getVoiceSections(voice: AgentVoice, opts?: PromptAssemblyOptions): PromptSection[] {
  return numbered(roleSections(voice, opts))
}

/**
 * External agent's role layer: keep only the execution base shared by all Agents, with
 * no built-in role division. Name / description / capability all rely on profile and
 * appended config; after creation it is a blank sheet.
 */
function externalAgentSections(agentId: string, opts?: PromptAssemblyOptions): PromptSection[] {
  const base = [
    SHARED_AGENT_PREFIX,
    promptBlock('tool_capabilities', ROLE_TOOL_CAPABILITIES_GUIDE),
    roleCompactionBlockFor(opts),
  ]
    .filter(Boolean)
    .join('\n\n')
  return numbered([
    {
      id: `${agentId}-base`,
      index: 0,
      title: 'Execution base',
      badge: 'Base',
      color: 'indigo',
      isCommon: true,
      pinned: true,
      content: base,
    },
  ])
}

/**
 * Uniformly fetch all prompt slices of one Agent.
 */
export function getAgentPromptSections(
  agentId: AgentProfileId,
  opts?: PromptAssemblyOptions,
): PromptSection[] {
  /*
   * External agents have no role division: take only the universal execution base.
   * An unknown id no longer falls back to tutor, avoiding the legacy semantics of 'a
   * new agent automatically inherits the tutor persona'.
   */
  if (!(AGENT_VOICES as readonly string[]).includes(agentId)) {
    return externalAgentSections(agentId, opts)
  }
  return getVoiceSections(agentId as AgentVoice, opts)
}

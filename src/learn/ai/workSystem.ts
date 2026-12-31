/**
 * Work system prompt: no persona — only the execution bases + this role's domain capabilities +
 * concrete procedure + delivery discipline. Reassembled on each run by promptFiles per the
 * current prompt file order; not frozen at creation.
 *
 * Base split (task-general vs learning business, NOT harness-general):
 * - Generic execution base (`base`): generic tool mechanics + generic working-session framing +
 *   role/work handoff, task lifecycle, delivery protocol, and web policy + fixed work API quick
 *   reference. Shared by built-in and external work; within Unyra's agent architecture this is
 *   the generic execution protocol.
 * - Learning execution base (`learningBase`): learning-workspace conventions, node/file authoring,
 *   and learning delivery paths; built-in learning roles only.
 * - Capabilities (`capabilities`): per-role workflow, layout, syntax, and discipline copy.
 */
import { GENERIC_WORK_BASE_GUIDE, LEARNING_WORK_EXECUTION_GUIDE, workConditionalGuideFor } from './workBase'
import { FILE_AUTHORING_GUIDE } from './agentCommonGuide'
import { WORK_ROLE_BRIEF } from './workGuide'
import { SHARED_TYPOGRAPHY_GUIDE } from './typographyGuide'
import { sharedWorkApiPrompt, workApiPromptPartsFor } from './apiPromptSections'
import { ALL_AGENTS_COMMON_PREFIX } from './agentSharedPrefix'
import { GENERIC_WORK_EXECUTION_BASE } from './executionBase'
import { voiceCopyOf } from './voiceCopy'
import { promptBlock, type PromptAssemblyOptions } from './promptFrames'
import { AGENT_VOICES, type AgentProfileId, type AgentVoice } from '../../agent/agentProfile'

const CONTENT_ROLES: readonly AgentProfileId[] = ['tutor', 'examiner', 'designer']

export interface WorkSystemSections {
  /** Generic execution base: every work (built-in/external), task-general project agent architecture */
  base: string
  /** Learning execution base: learning-workspace conventions, file authoring, and learning delivery paths */
  learningBase: string
  /** Role division, typography, dynamic API, syntax, workflow, and domain discipline */
  capabilities: string
}

export type WorkSystemSectionId = keyof WorkSystemSections

/** Injection order (also the default order of file items on the settings page) */
export const WORK_SYSTEM_SECTION_ORDER: readonly WorkSystemSectionId[] = ['base', 'learningBase', 'capabilities']

export const WORK_SYSTEM_SECTION_TITLES: Record<WorkSystemSectionId, string> = {
  base: 'Generic execution base',
  learningBase: 'Learning execution base',
  capabilities: 'Procedures',
}

export function workSystemSections(role: AgentProfileId, opts?: PromptAssemblyOptions): WorkSystemSections {
  /*
   * Generation order mirrors the role prompt: generic execution base first (byte-identical
   * across all agents), then the learning execution base (built-in learning roles only), then
   * role-specific capabilities. Conditional tails (`<skill_rules>`) stay at the very end so
   * toggling them never invalidates the long static prefix.
   */
  const genericBase = [
    ALL_AGENTS_COMMON_PREFIX,
    GENERIC_WORK_EXECUTION_BASE,
    GENERIC_WORK_BASE_GUIDE,
    promptBlock('tool_capabilities', sharedWorkApiPrompt()),
  ]
    .filter(Boolean)
    .join('\n\n')
  /*
   * External agents' work layer has the same task-general role/work execution protocol and
   * fixed work API quick reference; it has no learning execution base (learning rules,
   * node/file authoring, learning delivery paths) and no built-in role capabilities. Extra
   * capabilities come from the runtime (`api.__help()`) and the external agent's own config.
   */
  if (!(AGENT_VOICES as readonly string[]).includes(role)) {
    return { base: genericBase, learningBase: '', capabilities: '' }
  }

  const voice = role as AgentVoice
  const files = promptBlock('files_rules', FILE_AUTHORING_GUIDE)
  const conditionalTail = workConditionalGuideFor({ skills: opts?.skills, fileContent: opts?.fileContent })
  const api = workApiPromptPartsFor(voice)
  const copy = voiceCopyOf(voice)
  const typography = CONTENT_ROLES.includes(voice) ? SHARED_TYPOGRAPHY_GUIDE : ''

  const learningBase = [
    files,
    LEARNING_WORK_EXECUTION_GUIDE,
  ]
    .filter(Boolean)
    .join('\n\n')
  const capabilities = [
    promptBlock('work_role', WORK_ROLE_BRIEF[voice]),
    promptBlock('content_layout', typography),
    promptBlock('tool_capabilities', api.variable),
    promptBlock('content_syntax', copy?.syntax.join('\n\n') ?? ''),
    promptBlock('work_discipline', (copy?.discipline ?? []).join('\n')),
    conditionalTail,
  ]
    .filter((part) => part.trim())
    .join('\n\n')
  return { base: genericBase, learningBase, capabilities }
}

export function buildWorkSystem(role: AgentProfileId, opts?: PromptAssemblyOptions): string {
  const s = workSystemSections(role, opts)
  return [s.base, s.learningBase, s.capabilities].filter(Boolean).join('\n\n')
}

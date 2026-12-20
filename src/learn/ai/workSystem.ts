/**
 * Work system prompt: no persona — only the execution base + this role's domain capabilities +
 * concrete procedure + delivery discipline. Reassembled on each run by promptFiles per the current
 * prompt file order; not frozen at creation.
 */
import { WORK_BASE_GUIDE, workConditionalGuideFor } from './workBase'
import { WORKSPACE_AUTHORING_GUIDE } from './agentCommonGuide'
import { WORK_ROLE_BRIEF } from './workGuide'
import { SHARED_TYPOGRAPHY_GUIDE } from './typographyGuide'
import { sharedWorkApiPrompt, workApiPromptPartsFor } from './apiPromptSections'
import { ALL_AGENTS_COMMON_PREFIX } from './agentSharedPrefix'
import { voiceCopyOf } from './voiceCopy'
import { promptBlock, type PromptAssemblyOptions } from './promptFrames'
import { AGENT_VOICES, type AgentProfileId, type AgentVoice } from '../../agent/agentProfile'

const CONTENT_ROLES: readonly AgentProfileId[] = ['tutor', 'examiner', 'designer']

export interface WorkSystemSections {
  /** Execution base + fixed-plane API (work's top section) */
  base: string
  /** Role division, typography, dynamic API, syntax, workflow, and domain discipline */
  capabilities: string
}

export type WorkSystemSectionId = keyof WorkSystemSections

/** Injection order (also the default order of file items on the settings page) */
export const WORK_SYSTEM_SECTION_ORDER: readonly WorkSystemSectionId[] = ['base', 'capabilities']

export const WORK_SYSTEM_SECTION_TITLES: Record<WorkSystemSectionId, string> = {
  base: '执行基座',
  capabilities: '能力规程',
}

export function workSystemSections(role: AgentProfileId, opts?: PromptAssemblyOptions): WorkSystemSections {
  /*
   * The first section is the shared `<agent_common>` used by all agents (tool mechanics, general
   * discipline), byte-identical in source with the role prompt: each statement is written once, so
   * role and work never conflict over two wordings (execution book 3.1, 2026-12-02). WORK_BASE_GUIDE
   * keeps only the work-specific identity / task / delivery.
   *
   * Cache-friendly order: all static blocks (common -> workspace -> work base -> fixed API) come
   * first; role-specific blocks follow; conditional tail blocks (`<skill_rules>` only when the
   * agent has skills mounted, `<file_content_rules>` only for a file-content task) are appended at
   * the very end, so toggling them never invalidates the long static prefix. Omitted options default
   * to true so previews and static builds keep the complete copy.
   */
  const common = ALL_AGENTS_COMMON_PREFIX
  /** Work-only block: path aliases, node-writing lookup, files.* byte boundary (the role layer has no files / writable node surface) */
  const workspace = promptBlock('workspace_rules', WORKSPACE_AUTHORING_GUIDE)
  const conditionalTail = workConditionalGuideFor({ skills: opts?.skills, fileContent: opts?.fileContent })
  /*
   * External agents' work layer has only the shared execution base: no built-in role domain
   * capabilities, typography, syntax, or workflow rules; appended capabilities load from the
   * profile's apiAdditions and device config.
   */
  if (!(AGENT_VOICES as readonly string[]).includes(role)) {
    const base = [common, workspace, WORK_BASE_GUIDE, promptBlock('tool_capabilities', sharedWorkApiPrompt()), conditionalTail]
      .filter(Boolean)
      .join('\n\n')
    return { base, capabilities: '' }
  }

  const voice = role as AgentVoice
  const api = workApiPromptPartsFor(voice)
  const copy = voiceCopyOf(voice)
  const typography = CONTENT_ROLES.includes(voice) ? SHARED_TYPOGRAPHY_GUIDE : ''
  const base = [common, workspace, WORK_BASE_GUIDE, promptBlock('tool_capabilities', api.fixed)].filter(Boolean).join('\n\n')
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
  return { base, capabilities }
}

export function buildWorkSystem(role: AgentProfileId, opts?: PromptAssemblyOptions): string {
  const s = workSystemSections(role, opts)
  return [s.base, s.capabilities].filter((part) => part.trim()).join('\n\n')
}

/**
 * The two prompt entry points for the learning flow:
 * 1. buildTeacherSystem — the teaching Agent's system prompt. Describes the goal only, not the
 *    current node: the context is goal-level; node background is no longer injected with messages,
 *    and the model calls api.node.list on demand when it needs it.
 * 2. generateShortAnnotation — the old one-shot 'learn' gloss. 'learn' now goes through the understand
 *    Agent (with gloss read/write tools); this export is kept for compatibility only.
 *
 * Node titles and descriptions are no longer produced here: on node creation a 'generate description'
 * model request is not sent first; that work is written into the Agent's hidden instructions (see the
 * 'start lecture' built-in workflow in learn/workflows). The node appears instantly on one click, without
 * waiting on a model round trip over an empty document.
 *
 * The persona is not part of the system prompt (changed 2026-09): any profile edit would invalidate the
 * whole prefix, while most turns never use a single persona field. The tutor now fetches it proactively
 * via api.userInfo.get() (see the 'learner persona' section in EXECUTE_GUIDE below), so the prompt only
 * relates to the learning goal and the prefix stays stable. The old one-shot gloss also relied on the
 * caller passing the persona, but that path has no callers left.
 *
 * What this file owns: the two learn-layer entry points tied to AI generation (external barrel). The
 * implementations live under learn/ai/ by responsibility; this file only re-exports the original two
 * exports verbatim, so callers (learn/useAgent, tests/persona) need no changes.
 * - ai/executeGuide.ts  usage guide for the execute tool (the longest prompt section)
 * - ai/guides.ts        the remaining writing guides (rich content, structure planning, two link
 *   syntaxes, study state)
 * - ai/teacherSystem.ts teaching Agent system prompt
 * - ai/annotation.ts    old one-shot 'learn' gloss (kept for compatibility) and PDF selection
 *   explanation
 */

export { generateShortAnnotation } from './ai/annotation'
export { buildTeacherSystem } from './ai/teacherSystem'
export { buildVoiceSystem, buildDispatcherSystem, buildExaminerSystem, buildDesignerSystem } from './ai/agentTeamSystem'
export { ALL_AGENTS_COMMON_PREFIX, SHARED_AGENT_PREFIX } from './ai/agentSharedPrefix'
export { COMPONENT_SYNTAX_GUIDE } from '../lib/componentBlock'
export {
  COMMON_ALL_AGENTS_PREFIX_PROMPT,
  COMMON_TEAM_COLLABORATION_PROMPT,
  COMMON_EXECUTION_DISCIPLINE_PROMPT,
  COMMON_COMPACT_WORKFLOW_PROMPT,
  COMMON_EXECUTION_PREFIX_PROMPT,
  getAgentPromptSections,
  type PromptSection,
  type PromptSectionColor,
} from './ai/promptSections'


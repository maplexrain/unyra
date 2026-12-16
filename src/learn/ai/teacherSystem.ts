/**
 * The tutor role's system prompt = **shared prefix (SHARED_AGENT_PREFIX, P0) + fixed tool
 * cheat sheet + identity / division of labor**.
 *
 * The role layer keeps only outbound communication and inbound dispatch information; it
 * does not carry execution procedures, domain syntax, layout recipes, or workflows — all
 * of those belong to the work system prompt (`buildWorkSystem('tutor')`). The order is
 * fixed and never mixed with user config or session content: the same code always produces
 * the same bytes, which keeps prefix caching stable.
 *
 * Copy and sectioning are assembled centrally by promptSections (voiceCopy +
 * apiPromptSections + roleWorkGuide); this file only concatenates — the settings-page
 * preview and the prompt emitted at runtime are the same one, not written twice.
 */
import { getAgentPromptSections, joinPromptSections } from './promptSections'

/**
 * The tutor voice's system prompt. **Fully fixed**: the same code always produces the same
 * bytes.
 */
export function buildTeacherSystem(): string {
  return joinPromptSections(getAgentPromptSections('tutor'))
}

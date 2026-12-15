/**
 * System prompts for team roles (other than the tutor) and the unified per-role entry
 * (buildVoiceSystem). The tutor's prompt lives in teacherSystem (buildTeacherSystem).
 *
 * Structural discipline mirrors the tutor: shared prefix (SHARED_AGENT_PREFIX, P0) -> shared
 * typography and visual spec (content roles only) -> fixed tool quick reference (shared by all)
 * -> role positioning -> your division of labor -> dedicated syntax -> built-in workflow rules
 * (compact lives in the shared prefix) -> role-specific discipline -> learner addendum.
 * All copy and sections are assembled centrally by promptSections (voiceCopy + typographyGuide +
 * apiPromptSections); here sections are selected per role and reassembled, so the settings-page
 * preview and the runtime bytes match. The first turn that takes over the session freezes the
 * result into Conversation.systemPrompt as usual.
 */

import type { AgentVoice } from '../../agent/agentProfile'
import { getAgentPromptSections, joinPromptSections } from './promptSections'
import { buildTeacherSystem } from './teacherSystem'

function buildVoice(voice: AgentVoice): string {
  return joinPromptSections(getAgentPromptSections(voice))
}

/** Dispatcher: intake / assignment / tracking / delivery only, never executes itself; external workflows are routed straight by the dispatcher according to claim relationships. */
export function buildDispatcherSystem(): string {
  return buildVoice('dispatcher')
}

/** Examiner role: authoring exams / grading and explaining wrong answers */
export function buildExaminerSystem(): string {
  return buildVoice('examiner')
}

/** Classroom and lab designer role: video-style classrooms / super lab (classroom designer) */
export function buildDesignerSystem(): string {
  return buildVoice('designer')
}

/** Creator role (nvwa): creates / modifies / deletes external agents per user instruction */
export function buildNvwaSystem(): string {
  return buildVoice('nvwa')
}

/* ---------- Unified per-voice entry ---------- */

/** System prompt a voice receives on a new conversation (tutor goes through buildTeacherSystem; roles taking over the session are here) */
export function buildVoiceSystem(voice: AgentVoice): string {
  switch (voice) {
    case 'tutor':
      return buildTeacherSystem()
    case 'dispatcher':
      return buildDispatcherSystem()
    case 'examiner':
      return buildExaminerSystem()
    case 'designer':
      return buildDesignerSystem()
    case 'nvwa':
      return buildNvwaSystem()
  }
}

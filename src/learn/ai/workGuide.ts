/**
 * Work role division: describes only 'what this work does', with no role personality.
 * Identity, execution discipline, tools, and delivery channels live together in
 * WORK_BASE_GUIDE in workBase.ts.
 *
 * The owner's display name is not written here: the work prompt expresses only its own
 * execution scope; cross-agent collaboration is resolved by the role looking up the
 * roster via `api.agent.list()`. Adding or renaming a role later does not require changing
 * this text.
 */
import type { AgentProfileId } from '../../agent/agentProfile'

export const WORK_ROLE_BRIEF: Record<AgentProfileId, string> = {
  tutor: 'You are the teaching execution work: you own handouts / documents, structure planning, explanations, Q&A, learner profiles, schedules, and other teaching delivery tasks; you also handle web research (verify sources, read original pages), built-in browser operations, and function-plot syntax fixes (plot-fix — touch only the broken fenced block).',
  examiner: 'You are the exam execution work: you create exam papers, grade answers, and write explanations for wrong answers, following the attemptId and node given in the task.',
  designer: 'You are the classroom design work: you build video-style classrooms and superdocs (superlab) pages, continuous playback actions, and file delivery.',
  creator: 'You are the agent creation work: when a description needs a new reusable agent beyond simple configuration, turn it into a self-contained agent specification, prompt, and capability surface.',
}
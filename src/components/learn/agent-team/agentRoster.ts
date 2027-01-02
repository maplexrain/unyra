/**
 * **Role registry** for the role roster left column (pure display data): each role's label,
 * default duty subtitle, fallback icon, and colors. Runtime conventions (profile overrides
 * for name / avatar, api and workflow surfaces) live in agent/agentProfile; this only owns
 * 'how the left column renders'.
 */

import { GraduationCap, NotebookPen, Palette, Sparkles, type LucideIcon } from 'lucide-react'
import { AGENT_ROLE_IDS } from '../../../agent/agentSchema'
import type { AgentTeamMode } from './conversationList'

/** Latest activity for the roster subtitle: take the most recent by time among thinking / work / direct chat messages */
export interface AgentVoiceActivity {
  kind: 'mind' | 'work' | 'channel'
  text: string
  at: number
}

/** Recent activity stats for one role (computed by AgentSlot per goal scope, consumed by roster contact cards) */
export interface AgentVoiceStats {
  running: boolean
  hasAsk: boolean
  preview?: string
  /** Latest live activity; when present it takes priority over preview and 'running…' */
  activity?: AgentVoiceActivity
  lastTime?: number
  count?: number
  /** Unread agent messages in this role's direct chat (0 hides the red dot) */
  unread?: number
}

/** Default recent-activity text for each role (used when there are no stats) */
export const EMPTY_VOICE_STATS: AgentVoiceStats = { running: false, hasAsk: false }

export interface AgentRosterMeta {
  /** Fallback subtitle when there is no conversation (same convention as AGENT_ROLE_BLURB in agentProfile) */
  blurb: string
  /** Empty-state copy for the conversation list (follows the role name and function) */
  emptyHint: string
  /** Fallback icon when the profile has no avatar configured */
  fallbackIcon: LucideIcon
  /** Avatar background color (active state) */
  avatarClass: string
  /** Role badge color (active state) */
  ringClass: string
  /** Unified text color for role names: no longer colored per role; chat / group chat / thinking headers match */
  nameClass: string
}

/** Left column order: mentor / handler roles (display order, unrelated to the runtime roster order) */
export const AGENT_ROSTER_META: Record<AgentTeamMode, AgentRosterMeta> = {
  tutor: {
    blurb: 'Teaching & coordination · research & fixes',
    emptyHint: 'No conversation yet: state your request or start from a workflow',
    fallbackIcon: GraduationCap,
    avatarClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/25',
    ringClass: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
    nameClass: 'text-ink-strong',
  },
  examiner: {
    blurb: 'Exam authoring · grading & mistake explanations',
    emptyHint: 'No conversation yet: exam authoring and grading tasks land here automatically',
    fallbackIcon: NotebookPen,
    avatarClass: 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/25',
    ringClass: 'bg-violet-500/15 text-violet-600 dark:text-violet-300',
    nameClass: 'text-ink-strong',
  },
  designer: {
    blurb: 'Video classrooms · super labs',
    emptyHint: 'No conversation yet: lesson and lab tasks land here automatically',
    fallbackIcon: Palette,
    avatarClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/25',
    ringClass: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
    nameClass: 'text-ink-strong',
  },
  creator: {
    blurb: 'Agent creation · custom agents',
    emptyHint: 'Describe the agent you want, and I will create it for you',
    fallbackIcon: Sparkles,
    avatarClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
    ringClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300',
    nameClass: 'text-ink-strong',
  },
}

/**
 * Display order in the left column (mentor / examiner / designer / creator; free chat is not in
 * the team roster).
 *
 * 2026-12-04: research turtle and repair turtle merged into mentor (user instruction); the
 * roster keeps three active roles (2026-12-28: the dispatcher role was removed; 2027-01-02:
 * the agent creator role was added, then hidden behind AGENT_CREATOR_ENABLED).
 */
export const AGENT_ROSTER_ORDER: readonly AgentTeamMode[] = AGENT_ROLE_IDS

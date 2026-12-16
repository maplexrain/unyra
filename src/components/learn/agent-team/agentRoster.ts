/**
 * **Role registry** for the role roster left column (pure display data): each role's label,
 * default duty subtitle, fallback icon, and colors. Runtime conventions (profile overrides
 * for name / avatar, api and workflow surfaces) live in agent/agentProfile; this only owns
 * 'how the left column renders'.
 */

import { GraduationCap, NotebookPen, Palette, Route, Sparkles, type LucideIcon } from 'lucide-react'
import type { AgentTeamMode } from './conversationList'

/** Latest activity for the roster subtitle: take the most recent by time among thinking / work / private chat messages */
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
  /** Unread agent messages in this role's private chat (0 hides the red dot) */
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

/** Left column order: dispatcher (task entry) / mentor / four handler roles (display order, unrelated to the runtime roster order) */
export const AGENT_ROSTER_META: Record<AgentTeamMode, AgentRosterMeta> = {
  tutor: {
    blurb: '主讲与协调 · 调研与修复',
    emptyHint: '还没有对话：直接说需求，或从工作流发起',
    fallbackIcon: GraduationCap,
    avatarClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/25',
    ringClass: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
    nameClass: 'text-ink-strong',
  },
  dispatcher: {
    blurb: '接需求 · chat 派单 / work · 交付汇报',
    emptyHint: '还没有会话：把需求直接说给我，或由工作流触发',
    fallbackIcon: Route,
    avatarClass: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/25',
    ringClass: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300',
    nameClass: 'text-ink-strong',
  },
  examiner: {
    blurb: '出卷 · 判分与错题讲解',
    emptyHint: '还没有会话：出卷与阅卷任务会自动落到这里',
    fallbackIcon: NotebookPen,
    avatarClass: 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/25',
    ringClass: 'bg-violet-500/15 text-violet-600 dark:text-violet-300',
    nameClass: 'text-ink-strong',
  },
  designer: {
    blurb: '视频课堂 · 超级实验室',
    emptyHint: '还没有会话：课件与实验任务会自动落到这里',
    fallbackIcon: Palette,
    avatarClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/25',
    ringClass: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
    nameClass: 'text-ink-strong',
  },
  nvwa: {
    blurb: '造物 · 外部 agent 增删改查',
    emptyHint: '还没有会话：告诉我想造一个什么样的智能体，或要改哪一位',
    fallbackIcon: Sparkles,
    avatarClass: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/25',
    ringClass: 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-300',
    nameClass: 'text-ink-strong',
  },
}

/**
 * Display order in the left column (mentor / dispatcher / three handler roles; free chat is
 * not in the team roster).
 *
 * 2026-12-04: research turtle and repair turtle merged into mentor (user instruction); the
 * roster keeps four active roles. Nvwa turtle (`nvwa`) is **temporarily removed from the
 * roster registry** (user 2026-12-03: the project launches soon, so the creation surface
 * stays hidden for now). Her capability surface / prompts / agentAdmin all remain; she only
 * does not appear in the left column, group chat members, or ordering. After finishing up,
 * add `'nvwa'` back to this line; no call sites need changing.
 */
export const AGENT_ROSTER_ORDER: readonly AgentTeamMode[] = [
  'tutor',
  'dispatcher',
  'examiner',
  'designer',
  // 'nvwa',
]

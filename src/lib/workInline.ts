/**
 * Data source and parsing helpers for the work status block under the message list.
 *
 * The body no longer parses `[title](work: work-id)`: state is rendered uniformly by WorkDock
 * from the work ledger. `work-id` may be the work name or its internal id; on name collision,
 * the one with live output and most recent activity wins.
 */
import type { AgentPart, Conversation, WorkSession } from '../agent/types'
import { lastLineOf } from './lastLine'
import { t } from '../i18n'

export interface WorkInlineRun {
  workId: string
  runId: string
  /** Start time of the live round; latest wins when a same-name work has multiple live rounds */
  ts: number
  /** Session the live round belongs to; used to filter by target in group-chat summaries */
  conversationId?: string
  parts: AgentPart[]
}

export interface WorkInlineSource {
  sessions: WorkSession[]
  live: WorkInlineRun[]
}

/** Assemble the data source for body quotes from a target's (or several sessions') work ledger and live rounds. */
export function workInlineSourceOf(
  conversations: Conversation[],
  live: WorkInlineRun[],
  goalId?: string | null,
): WorkInlineSource {
  const scoped = goalId ? conversations.filter((c) => c.goalId === goalId) : conversations
  const ids = new Set(scoped.map((c) => c.id))
  return {
    sessions: scoped.flatMap((c) => c.works?.sessions ?? []),
    live: live
      .filter((run) => !run.conversationId || ids.has(run.conversationId))
      .map(({ workId, runId, ts, parts }) => ({ workId, runId, ts, parts })),
  }
}

export type WorkInlineActivity =
  | { kind: 'thinking'; key: string; text: string }
  | { kind: 'text'; key: string; text: string }
  | { kind: 'tool'; key: string; text: string; name: string; args: string }
  | { kind: 'idle'; key: string; text: string; error?: boolean }

/** Find a work session by name / id; on name collision, prefer the running one, then the most recently active. */
export function resolveWorkInline(
  source: WorkInlineSource | undefined,
  workRef: string,
): { session: WorkSession; live?: WorkInlineRun } | null {
  if (!source) return null
  const ref = workRef.trim()
  if (!ref) return null
  const candidates = source.sessions.filter((w) => w.name === ref || w.id === ref)
  if (!candidates.length) return null

  const liveOf = (w: WorkSession) =>
    source.live
      .filter((run) => run.workId === w.id)
      .sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0))[0]

  const session = candidates
    .slice()
    .sort((a, b) => {
      const liveA = liveOf(a)
      const liveB = liveOf(b)
      if (Boolean(liveA) !== Boolean(liveB)) return liveA ? -1 : 1
      return b.lastActiveAt - a.lastActiveAt
    })[0]

  return { session, ...(liveOf(session) ? { live: liveOf(session) } : {}) }
}

function parseToolTitle(name: string, args: string): string {
  try {
    const parsed = JSON.parse(args) as { description?: unknown }
    const description = typeof parsed.description === 'string' ? parsed.description.trim() : ''
    return description || name || 'execute'
  } catch {
    return name || 'execute'
  }
}

function cleanInline(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** Preview reads only the last line of the current content; keep whitespace within a line so code/formulas are not flattened. */
function tailInline(text: string): string {
  return lastLineOf(text).trim()
}

type PickedPart = {
  part: Extract<AgentPart, { type: 'thinking' | 'text' | 'tool' }>
  key: string
}

function latestVisiblePart(parts: AgentPart[], prefix: string): PickedPart | null {
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i]
    if (part.type === 'thinking' || part.type === 'text') {
      return { part, key: `${prefix}:${i}` }
    }
    if (part.type === 'tool') {
      return { part, key: `${prefix}:${part.id}` }
    }
    // hop / prompt-module / channel-message / notice are not 'what it is doing now';
    // keep looking back, so the status line is not flushed blank by internal boundaries.
  }
  return null
}

function activityOfPart(picked: PickedPart): WorkInlineActivity {
  if (picked.part.type === 'thinking') {
    return {
      kind: 'thinking',
      key: picked.key,
      text: tailInline(picked.part.text) || 'Thinking…',
    }
  }
  if (picked.part.type === 'text') {
    return {
      kind: 'text',
      key: picked.key,
      text: tailInline(picked.part.text) || 'Waiting for output…',
    }
  }
  return {
    kind: 'tool',
    key: picked.key,
    text: parseToolTitle(picked.part.name, picked.part.args),
    name: picked.part.name,
    args: picked.part.args,
  }
}

function lastStoredActivity(session: WorkSession): WorkInlineActivity | null {
  for (let i = session.messages.length - 1; i >= 0; i--) {
    const message = session.messages[i]
    if (message.role !== 'assistant') continue
    const picked = latestVisiblePart(message.parts, message.id)
    if (picked) return activityOfPart(picked)
  }
  return null
}

/**
 * The most worth-showing line in live parts ('thinking / writing / which tool was called').
 * The role's thinking stream and the work's live stream share the same fragment-picking rules.
 */
export function liveActivityOfParts(parts: AgentPart[], prefix: string): WorkInlineActivity | null {
  const picked = latestVisiblePart(parts, prefix)
  return picked ? activityOfPart(picked) : null
}

/**
 * Source of the second line of the status component: live stream first; when idle, fall back
 * to the last visible fragment of that work's latest assistant reply. One fragment only,
 * history is not concatenated (the next step overrides the previous).
 */
export function workActivityOf(session: WorkSession, live?: WorkInlineRun): WorkInlineActivity {
  if (live?.parts.length) {
    const picked = latestVisiblePart(live.parts, live.runId ?? `live:${live.workId}`)
    if (picked) return activityOfPart(picked)
  }
  if (session.status === 'running') {
    return { kind: 'idle', key: `running:${session.id}`, text: t('Preparing…') }
  }
  const stored = lastStoredActivity(session)
  if (stored) return stored
  const issue = session.lastIssue?.trim()
  if (issue) {
    return {
      kind: 'idle',
      key: `issue:${session.id}`,
      text: cleanInline(issue),
      ...(session.status === 'error' ? { error: true } : {}),
    }
  }
  return {
    kind: 'idle',
    key: `idle:${session.id}`,
    text: session.runs > 0 ? 'This run is complete' : 'Waiting for a task',
  }
}

/**
 * The agent roster's 'latest activity': pick the newest entry by timestamp among thinking
 * runs, work runs and private-channel messages.
 *
 * The roster is not a task panel and occupies only one subtitle line; so here we do not
 * stitch history together, we return a single short sentence ready to display.
 * - Thinking run: take the last visible chunk from the live parts (thought / body / tool
 *   name);
 * - Work run: take the work live stream, prefixed with the work name, so users see who is
 *   running instead of just 'calling';
 * - Private message: only the user channel, body compressed with the same short-summary
 *   rules as chat bubbles.
 */
import type { AgentPart, Conversation } from '../../../agent/types'
import { liveActivityOfParts, workActivityOf, type WorkInlineRun } from '../../../lib/workInline'
import { plainPreview } from '../agent-team/conversationList'
import type { AgentVoiceActivity } from '../agent-team/agentRoster'
import { t } from '../../../i18n'

interface StreamLike {
  parts: AgentPart[]
}

function previewChannelText(text: string): string {
  const short = text.split(/\n\s*---\s*\n/)[0] ?? text
  const clean = plainPreview(short)
  return clean.length > 32 ? `${clean.slice(0, 32)}…` : clean
}

function latestChannelMessage(conv: Conversation): { text: string; at: number } | null {
  let best: { text: string; at: number } | null = null
  for (const msg of conv.channels ?? []) {
    if (msg.kind !== 'user' || !msg.text.trim()) continue
    if (!Number.isFinite(msg.ts)) continue
    if (!best || msg.ts >= best.at) best = { text: previewChannelText(msg.text), at: msg.ts }
  }
  return best && best.text ? best : null
}

function newer(
  current: AgentVoiceActivity | null,
  candidate: AgentVoiceActivity | null,
): AgentVoiceActivity | null {
  if (!candidate || !candidate.text.trim()) return current
  if (!current) return candidate
  return candidate.at >= current.at ? candidate : current
}

/**
 * Take the latest activity across all conversations of a role.
 *
 * `streams` is useAgent's per-conversation stream slot; `running` only supplies a fallback
 * copy for a thinking turn that is running but has not emitted its first chunk yet, so a
 * live activity indicator does not leave the subtitle stuck on an old message.
 */
export function latestAgentVoiceActivity(args: {
  conversations: readonly Conversation[]
  workRuns: readonly WorkInlineRun[]
  streams?: Record<string, StreamLike>
  running?: Record<string, boolean | undefined>
}): AgentVoiceActivity | null {
  const { conversations, workRuns, streams, running } = args
  let best: AgentVoiceActivity | null = null
  for (const conv of conversations) {
    const channel = latestChannelMessage(conv)
    if (channel) best = newer(best, { kind: 'channel', text: channel.text, at: channel.at })

    for (const run of workRuns) {
      if (run.conversationId !== conv.id) continue
      const session = conv.works?.sessions.find((w) => w.id === run.workId)
      const activity = session
        ? workActivityOf(session, run)
        : liveActivityOfParts(run.parts, run.runId ?? `work:${run.workId}`)
      const text = activity?.text?.trim()
      if (!text) continue
      const label = session?.name?.trim() || t('Working')
      best = newer(best, { kind: 'work', text: `${label} · ${text}`, at: run.ts })
    }

    const stream = streams?.[conv.id]
    if (running?.[conv.id] || stream?.parts.length) {
      const activity = liveActivityOfParts(stream?.parts ?? [], `mind:${conv.id}`)
      const text = activity?.text?.trim() || t('Thinking…')
      const at = conv.inflight?.startedAt ?? conv.updatedAt ?? 0
      best = newer(best, { kind: 'mind', text, at })
    }
  }
  return best
}

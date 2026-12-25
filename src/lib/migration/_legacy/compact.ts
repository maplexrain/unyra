import { AGENT_VOICES, LEGACY_VOICE_ALIAS, type AgentVoice } from '../../../agent/agentProfile'
import type { ContextSummary, Conversation, ConversationMessage } from '../../../agent/types'
import { t } from '../../../i18n'

/**
 * Context compaction: **the agent writes a handoff summary itself**.
 *
 * Difference from the previous version (as required):
 * - Previously the host fired a separate model request 'read old draft, write new draft' (rendering
 *   the whole history into a draft then asking the model to summarize), keeping the last N verbatim
 *   messages after compaction;
 * - Now it is **one workflow + one execute api**: the tutor already sees the whole context, so it
 *   writes the summary directly (api.compact), no longer spending another 'send the history again'
 *   round-trip on compression; after compaction all old messages are **retired**, no verbatim
 *   message kept — the summary is the first message.
 *
 * Three boundaries:
 * 1. **Timing**: api.compact only writes the summary into the session (pending: true). The context
 *    cannot be pulled out from under the running loop, so the real 'retire + summary becomes the first
 *    message' happens **after this round's agent loop ends** (see useAgent's finally and applyCompaction).
 * 2. **System prompt untouched**: the summary is one user message, prepended to the messages after the
 *    system prompt (see summaryBlock and useAgent's toChatHistory). The system prompt stays fixed at
 *    the target level, so the server's prefix cache is not invalidated whole by compaction.
 * 3. **Unfinished work must stay high-fidelity**: the summary has two halves — `tasks` (undelivered
 *    items, one per line, with file / node / where it stopped) and `text` (body summary). Task detail
 *    is the easiest and most fatal part to lose in compaction, so it is its own field, placed before
 *    the body when assembled into context (see summaryBlock).
 */

/** The summary counts only at this length; a few dozen-char 'summary' just means it did not do the job */
export const MIN_SUMMARY_CHARS = 80
/** Body summary cap; truncated above it (the task half is not truncated) */
export const MAX_SUMMARY_CHARS = 6000
/** Max number of unfinished items and chars per item */
export const MAX_TASKS = 20
export const MAX_TASK_CHARS = 400
/**
 * Do not compact when fewer than this many messages are alive.
 *
 * A compaction starts a workflow round (costs money), while three or four messages take little
 * context anyway — compressing saves nothing and turns what was just said into a paraphrase.
 */
export const MIN_ACTIVE_MESSAGES = 4

/** Message length (body + tool results + injected module full text; tool parameters do not count — they are process, not content) */
export function messageChars(m: ConversationMessage): number {
  let n = 0
  for (const p of m.parts) {
    if (p.type === 'text' || p.type === 'thinking') n += p.text.length
    else if (p.type === 'tool') n += p.result.length
    else if (p.type === 'prompt-module') n += p.text.length
  }
  return n
}

/** Still-alive messages (not retired) — these are what actually enter the context */
export function activeMessages(messages: ConversationMessage[]): ConversationMessage[] {
  return messages.filter((m) => !m.retired)
}

/** At threshold, and something worth compacting: only then is a compaction round worth starting */
export function shouldCompact(activeCount: number, ratio: number, threshold: number): boolean {
  return ratio >= threshold && activeCount >= MIN_ACTIVE_MESSAGES
}

/**
 * api.compact input validation and summary shaping.
 *
 * A too-short summary is rejected outright: the model occasionally says 'I'm compacted' then hands
 * over an empty sentence — once that summary takes effect, the preceding context is really gone.
 * Better to make it rewrite once (the error message says what to write).
 */
export function buildSummary(
  input: { summary?: unknown; tasks?: unknown },
  now = Date.now(),
): { ok: true; summary: ContextSummary } | { ok: false; error: string } {
  const text = typeof input.summary === 'string' ? input.summary.trim() : ''
  if (!text) {
    return { ok: false, error: 'compact requires summary (the handoff summary body, Markdown); unfinished items go into tasks' }
  }
  if (text.length < MIN_SUMMARY_CHARS) {
    return {
      ok: false,
      error: 'Summary too short (only ' + text.length + ' chars, at least ' + MIN_SUMMARY_CHARS + '): after compaction the original messages are all retired, so the summary is the only context. Rewrite this section covering learning goal and background / what has been explained / the learner\'s state / agreed conventions and terms.',
    }
  }
  const tasks = (Array.isArray(input.tasks) ? input.tasks : [])
    .map((t) => (typeof t === 'string' ? t.replace(/\s+/g, ' ').trim() : ''))
    .filter(Boolean)
    .slice(0, MAX_TASKS)
    .map((t) => (t.length > MAX_TASK_CHARS ? t.slice(0, MAX_TASK_CHARS) + '…' : t))
  const clipped = text.length > MAX_SUMMARY_CHARS ? text.slice(0, MAX_SUMMARY_CHARS) + '\n… (summary too long, truncated)' : text
  return { ok: true, summary: { at: now, text: clipped, tasks, messages: 0, chars: 0, pending: true } }
}

/**
 * Apply one compaction: **all still-alive messages retire**, the summary becomes the first message.
 *
 * Called by the host **after this round's loop ends** (see useAgent). The returned label is for the UI.
 * Returns as-is when there is no pending summary (idempotent: repeated calls do not mark off new
 * messages too — the criterion is summary.pending, cleared after one application).
 */
export function applyCompaction(conv: Conversation): { conv: Conversation; label: string } {
  const summary = conv.summary
  if (!summary || !summary.pending) return { conv, label: '' }
  const live = activeMessages(conv.messages)
  const messages = conv.messages.map((m) => (m.retired ? m : { ...m, retired: true }))
  const chars = live.reduce((n, m) => n + messageChars(m), 0)
  const next: ContextSummary = { ...summary, pending: false, messages: live.length, chars }
  return { conv: { ...conv, summary: next, messages }, label: compactLabel(next) }
}

/**
 * The summary is prepended to history as one **user message** (after the system prompt).
 *
 * system is not used: Anthropic does not accept intermediate system messages, and this summary must
 * follow the whole history; switching protocol would require switching spelling. Two messages
 * (user + assistant reply) are also not used — that would fabricate an extra fake conversation round.
 * The wording notes that 'the original messages are no longer available', so the model does not go
 * looking for 'the third point above you said'.
 *
 * **Unfinished work goes before the body**: after compaction the thing most likely to go wrong is
 * 'the item left half-done last time'; putting it before the summary body, the model knows what to
 * continue after the first few lines.
 */
export function summaryBlock(s: ContextSummary): string {
  const head =
    '【Compressed summary of the previous conversation】\n' +
    'The following is a summary of the earlier content of this conversation. The original messages are **no longer provided with this request**, ' +
    'but their content and conclusions below are authoritative; treat them as something you already know:'
  const tasks = s.tasks.length
    ? '\n\n## Unfinished work (continue as it is; do not start over)\n' + s.tasks.map((t) => '- ' + t).join('\n')
    : ''
  return head + tasks + '\n\n' + s.text.trim()
}

/** The UI note (used by the summary card at the top of the chat and the compaction-complete prompt) */
export function compactLabel(s: ContextSummary): string {
  const k = Math.max(1, Math.round(s.chars / 1000))
  const head = t('Context compacted: the previous {0} messages (about {1}k characters) were folded into the summary, kept in the conversation for reference only', s.messages, k)
  return head + (s.tasks.length ? t('; {0} unfinished tasks kept as they are', s.tasks.length) : '')
}

/**
 * **Migration** when reading a conversation back: fold the old structure (the throughId boundary)
 * into the new 'retired' marker.
 *
 * No full-field validation — the conversation message shape is guaranteed by the writer (existing
 * project convention, see files.ts). Old ContextSummary has no tasks / pending: after folding, all
 * count as 'already applied'.
 */
/* ---------- Load-time fix for the role field ---------- */

/** The role segment built into the deterministic session id (cv:<role>:<goalId>, see learn/roleWork/roles) */
const CV_VOICE_RE = /^cv:([a-z]+):/

/** Carries the role line from the persisted prompt: old sessions missing the voice tag are fixed once from this */
const VOICE_ROLE_MARKERS: ReadonlyArray<readonly [RegExp, AgentVoice]> = [
  [/examiner/, 'examiner'],
  // The grader has merged into the examiner: old sessions' persisted prompt signature maps to the successor
  [/grader/, 'examiner'],
  // The researcher merged into the tutor on 2026-12-04: old sessions' persisted prompt signature maps to the successor
  [/researcher/, 'tutor'],
]

function voiceFromId(id: string): AgentVoice | undefined {
  const seg = CV_VOICE_RE.exec(id)?.[1]
  if (!seg) return undefined
  if ((AGENT_VOICES as readonly string[]).includes(seg)) return seg as AgentVoice
  return LEGACY_VOICE_ALIAS[seg]  // Retired voices (grader / researcher / fixer) map to their successor
}

/**
 * Sessions missing the voice tag are fixed in place on load (idempotent): the role segment built into
 * the deterministic id is most trustworthy (it is the role session's address), then the role line in
 * the persisted system prompt (uuid sessions created by intermediate versions).
 * Consequence of not fixing: a carried session falls into the tutor bucket, and the user's
 * conversation enters an examiner-prompt session as tutor — UI identity and model identity split
 * (hit on a real device 2026-11-21).
 */
function healConversationVoice(raw: Conversation): Conversation {
  if (raw.voice) return raw
  const byId = voiceFromId(raw.id)
  if (byId) return { ...raw, voice: byId }
  const prompt = raw.systemPrompt ?? ''
  for (const [marker, voice] of VOICE_ROLE_MARKERS) {
    if (marker.test(prompt)) return { ...raw, voice }
  }
  return raw
}

export function migrateConversation(raw: Conversation): Conversation {
  const healed = healConversationVoice(raw)
  if (healed !== raw) return healed
  const s = raw.summary as unknown
  if (!s || typeof s !== 'object') return raw
  const old = s as Record<string, unknown>
  if (typeof old.throughId !== 'string') {
    // Already the new structure: only ensure tasks is an array (UI and summaryBlock read it directly)
    return { ...raw, summary: { ...(s as ContextSummary), tasks: Array.isArray(old.tasks) ? (old.tasks as string[]) : [] } }
  }
  const at = raw.messages.findIndex((m) => m.id === old.throughId)
  const messages = at < 0 ? raw.messages : raw.messages.map((m, i) => (i <= at ? { ...m, retired: true as const } : m))
  const covered = at < 0 ? raw.messages.filter((m) => m.retired).length : at + 1
  const chars = raw.messages.slice(0, covered < 0 ? 0 : covered).reduce((n, m) => n + messageChars(m), 0)
  return {
    ...raw,
    messages,
    summary: {
      at: typeof old.at === 'number' ? old.at : 0,
      text: typeof old.text === 'string' ? old.text : '',
      tasks: [],
      messages: covered,
      chars,
    },
  }
}


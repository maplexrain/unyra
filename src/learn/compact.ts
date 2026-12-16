import { AGENT_VOICES, LEGACY_VOICE_ALIAS, type AgentVoice } from '../agent/agentProfile'
import type { ContextSummary, Conversation, ConversationMessage } from '../agent/types'
import { t } from '../i18n'

/**
 * Context compaction: **the agent writes a handoff summary itself**.
 *
 * Difference from the previous version (per requirements):
 * - previously the host fired a separate 'read the old draft, write a new one' model
 *   request (render the whole history into a draft, then let the model summarize);
 *   after compaction the most recent N verbatim messages were kept;
 * - now it is **one workflow + one execute api**: the tutor already sees the whole
 *   context, let it write the summary directly (api.compact), no longer spending a
 *   second 're-send the whole history' pass just to compact; after compaction all old
 *   messages are **retired**, not one original message kept — the summary is the
 *   first message.
 *
 * Three boundaries:
 * 1. **When applied**: api.compact only writes the summary into the session
 *    (pending: true). Pulling context out from under a running loop is not allowed,
 *    so the actual 'retire + summary becomes the first message' happens **after this
 *    round's agent loop ends** (see useAgent's finally and applyCompaction).
 * 2. **System prompt untouched**: the summary is one user message, prepended to the
 *    message list, after the system prompt (see summaryBlock and useAgent's
 *    toChatHistory). The system prompt stays pinned at the top level so the
 *    server-side prefix cache is not invalidated wholesale by compaction.
 * 3. **Unfinished work kept high-fidelity**: the summary has two halves — `tasks`
 *    (what is not delivered yet, item by item, with file name / node / which step it
 *    is stuck at) and `text` (body summary). Task details are the easiest to lose and
 *    the most fatal part of compaction, so it gets its own field and is placed before
 *    the body when assembled into context (see summaryBlock).
 */

/**
 * The manual 'compact' system instruction sent to the agent (fixed text, must not be
 * rewritten).
 *
 * Unlike api.compact's automatic compaction: this round gives **no tools**; the
 * model outputs one plain-body snapshot only; the host stores the snapshot verbatim
 * as summary, and all previous messages are retired. See
 * applySnapshotCompression.
 */
export const CONTEXT_COMPRESSION_COMMAND = [
  '[SYSTEM COMMAND: CONTEXT COMPRESSION]',
  'Compress all conversation history above into a dense "task state snapshot" that replaces the current history and allows seamless continuation.',
  '',
  '### Strict constraints',
  '1. **Output form**: output the snapshot directly as **plain body text**. Do not call any tools, do not wrap in an outer code block (such as ```markdown), and do not output any preamble, closing remarks, explanation, or thinking process.',
  '2. **Length limit**: keep strictly within 1500-2000 tokens, using terse bullet points; no play-by-play narrative.',
  '3. **Pointers only, no verbatim copying**: do not paste large code blocks, full tool logs, or long text; keep only file paths, line numbers, function/class names, key config keys, or data IDs.',
  '4. **Zero factual distortion**: all paths, commands, error codes, and hard user requirements must be preserved verbatim; never invent or blur them.',
  '',
  '### Output format (output the body directly in the following 5 sections; write "None" when empty)',
  '',
  '## 1. Core goal and hard constraints',
  '- Final goal:',
  '- Explicit user requirements / prohibitions:',
  '',
  '## 2. Completed and verified progress',
  '- [artifact/change] -> [verification result] (e.g. `src/auth.ts:45` fixed token expiry check, unit tests pass)',
  '',
  '### 3. Failed attempts and pitfalls (avoid loops)',
  '- [attempted approach] -> [failure reason / key error]',
  '',
  '## 4. Key context index (Active Pointers)',
  '- Core files, key symbols, environment variables, or data IDs still needed later, each with one sentence on its role.',
  '',
  '## 5. Current breakpoint and next actions',
  '- Concrete actions to take immediately after compaction (name the tool, file, or step).',
].join('\n')

/**
 * The manual compression output directly becomes the summary, rather than the model
 * calling api.compact once more. Output too short is rejected (otherwise the prior
 * text is really gone); on success **all** messages are marked retired, folding away
 * even this round's hidden instruction and snapshot reply — the summary is the only
 * context.
 */
export function applySnapshotCompression(
  conv: Conversation,
  snapshot: string,
  now = Date.now(),
): Conversation | null {
  const text = snapshot.trim()
  if (text.length < MIN_SUMMARY_CHARS) return null
  const live = activeMessages(conv.messages)
  const summary: ContextSummary = {
    at: now,
    text: text.slice(0, MAX_SUMMARY_CHARS),
    // The unfinished items in the 5-section snapshot are already written in section 3's body; no separate tasks list
    tasks: [],
    messages: live.length,
    chars: live.reduce((sum, message) => sum + messageChars(message), 0),
  }
  return {
    ...conv,
    summary,
    messages: conv.messages.map((message) => (message.retired ? message : { ...message, retired: true })),
  }
}

/** A summary must be at least this long to count: a few dozen-character 'summary' only shows it did not do the job */
export const MIN_SUMMARY_CHARS = 80
/** Body summary upper limit; truncate when over (the tasks half is not truncated) */
export const MAX_SUMMARY_CHARS = 6000
/** Max unfinished items, and max characters per item */
export const MAX_TASKS = 20
export const MAX_TASK_CHARS = 400
/**
 * Do not compact when fewer than this many messages are alive.
 *
 * A compaction fires one workflow round (costs money), while three or four messages
 * barely take any context — compaction saves little and turns what was just said into
 * a retelling.
 */
export const MIN_ACTIVE_MESSAGES = 4

/** How many characters a message has (body + tool result + injected module full text; tool parameters excluded — they are process, not content) */
export function messageChars(m: ConversationMessage): number {
  let n = 0
  for (const p of m.parts) {
    if (p.type === 'text' || p.type === 'thinking') n += p.text.length
    else if (p.type === 'tool') n += p.result.length
    else if (p.type === 'prompt-module') n += p.text.length
  }
  return n
}

/** Messages still alive (not retired) — these are what actually enter context */
export function activeMessages(messages: ConversationMessage[]): ConversationMessage[] {
  return messages.filter((m) => !m.retired)
}

/** At threshold, and there is actually something to compact: only then worth firing a compaction round */
export function shouldCompact(activeCount: number, ratio: number, threshold: number): boolean {
  return ratio >= threshold && activeCount >= MIN_ACTIVE_MESSAGES
}

/**
 * Automatic compaction threshold: when context usage (input tokens / window) exceeds
 * it, run a compaction round first.
 *
 * Fixed at 0.7, not a setting — nobody would tune it, and tuning it wrong costs a
 * long session hitting the window limit outright. Why not wait for 0.9: in one round
 * the model jumps several times, each jump's input larger than the last (tool
 * results backfilled); at only 10% headroom the last jump easily hits the window
 * error, and **compaction itself** also costs one workflow round. Keep a 30% margin
 * to finish this round.
 */
export const AUTO_COMPACT_THRESHOLD = 0.7

/**
 * api.compact's input validation and summary shaping.
 *
 * Too-short summary rejected outright: the model occasionally says 'I compacted it'
 * then hands in an empty phrase — once that summary takes effect, the prior text is
 * really gone. Better to make it rewrite once (the error message states clearly what
 * to write).
 */
export function buildSummary(
  input: { summary?: unknown; tasks?: unknown },
  now = Date.now(),
): { ok: true; summary: ContextSummary } | { ok: false; error: string } {
  const text = typeof input.summary === 'string' ? input.summary.trim() : ''
  if (!text) {
    return { ok: false, error: 'compact requires summary (handoff summary body, Markdown); put unfinished items in tasks' }
  }
  if (text.length < MIN_SUMMARY_CHARS) {
    return {
      ok: false,
      error: 'Summary is too short (' + text.length + ' chars, minimum ' + MIN_SUMMARY_CHARS + '): after compaction all original messages become inactive and the summary is the only context. ' +
        'Rewrite it covering "learning goal and background / what has been explained / learner state / conventions and terms".',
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
 * Apply one compaction: **all alive messages retire**, the summary becomes the
 * first message.
 *
 * Called by the host **after this round's loop ends** (see useAgent). The returned
 * label is for the UI. Returns as-is when there is no pending summary (idempotent:
 * repeated calls do not mark off new messages too — the criterion is summary.pending,
 * cleared once applied).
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
 * The summary is attached at the front of history as one **user message** (after the
 * system prompt).
 *
 * system is not used: Anthropic does not accept mid-history system messages, and this
 * summary must travel with the whole history; switching protocol would require a
 * different writing. Two messages (user + assistant reply) are not used either —
 * that would invent a fake extra turn. The wording states 'original messages are no
 * longer provided', so the model does not go looking for 'your third point above'.
 *
 * **Unfinished work before the body**: after compaction the most likely trouble is
 * 'that half-finished thing from last time'; placing it before the summary body, the
 * model knows what to continue after the first few lines.
 */
export function summaryBlock(s: ContextSummary): string {
  const head =
    '[Compressed summary of earlier conversation]\n' +
    'The text below summarizes earlier content of this conversation. Those original messages **are no longer provided with this request**, ' +
    'but their content and conclusions follow the summary below; treat them as known:'
  const tasks = s.tasks.length
    ? '\n\n## Unfinished work (continue as-is, do not restart)\n' + s.tasks.map((t) => '- ' + t).join('\n')
    : ''
  return head + tasks + '\n\n' + s.text.trim()
}

/** The on-screen note (used both by the summary card at the top of the conversation and the compaction-done notice) */
export function compactLabel(s: ContextSummary): string {
  const k = Math.max(1, Math.round(s.chars / 1000))
  const head = t('上下文已压缩：前面 {0} 条消息（约 {1}k 字）已折进摘要，只在对话里留作查看', s.messages, k)
  return head + (s.tasks.length ? t('；未完成的 {0} 件事按原样保留', s.tasks.length) : '')
}

/**
 * **Migration** when reading back a conversation: fold the old structure (the
 * throughId boundary line) into the new 'retired' marker.
 *
 * No full-field validation — the message shape is guaranteed by the writer (existing
 * project convention, see files.ts). Legacy ContextSummary has no tasks / pending:
 * after folding, treat them all as 'already applied'.
 */
/* ---------- Load-time repair of the role field ---------- */

/** Role segment carried in the deterministic session id (cv:<role>:<goalId>, see learn/roleWork/roles) */
const CV_VOICE_RE = /^cv:([a-z]+):/

/** Role line carried over from the bound-role fixed prompt: legacy sessions missing the voice tag are repaired once by this */
const VOICE_ROLE_MARKERS: ReadonlyArray<readonly [RegExp, AgentVoice]> = [
  [/的命题官（examiner）：专精试卷命题/, 'examiner'],
  // Grader merged into examiner: legacy session fixed-prompt signature maps to the taker
  [/的判卷官（grader）：专精判分/, 'examiner'],
  // Researcher / fixer merged into tutor on 2026-12-04: legacy session fixed-prompt signature maps to the taker
  [/的资料员（researcher）：专精联网调研/, 'tutor'],
  [/的调研角色（researcher）：专精联网调研/, 'tutor'],
  [/的内容修复角色（fixer）：专精函数图像语法修复/, 'tutor'],
]

function voiceFromId(id: string): AgentVoice | undefined {
  const seg = CV_VOICE_RE.exec(id)?.[1]
  if (!seg) return undefined
  if ((AGENT_VOICES as readonly string[]).includes(seg)) return seg as AgentVoice
  return LEGACY_VOICE_ALIAS[seg]  // Retired voice parts (grader / researcher / fixer) map to the taker
}

/**
 * Sessions missing the voice tag are repaired in place on load (idempotent): the
 * role segment built into the deterministic id is most trustworthy (it is the role
 * session's address), next the role line in the bound system prompt (uuid sessions
 * created in the middle version). Consequence of not repairing: the taker session is
 * bucketed into the tutor slot, and the user's conversation enters an
 * examiner-prompt session as tutor — UI identity and model identity split (hit on a
 * real device 2026-11-21).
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
    // Already the new structure: only ensure tasks is an array (both the UI and summaryBlock read it directly)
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

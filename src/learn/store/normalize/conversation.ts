/** Conversation deserialization: messages, parts, references, images, attachments, summary, usage, and the legacy data's nodeId → goalId conversion. */

import type {
  AgentPart,
  ContextSummary,
  Conversation,
  ConversationMessage,
  MessageFile,
  MessageImage,
  MessageQuote,
  MessageUsage,
} from '../../../agent/types'
import { normalizeDelivery } from '../../../agent/delivery'
import { isRetiredVoiceConversation } from '../../../agent/agentProfile'
import { applyCompaction } from '../../compact'
import { recoverInterruptedTurn } from '../../agent/inflight'
import { migrateLegacySubagents, normalizeChannels, normalizeWorks } from '../../../agent/roleWork/registry'
import { backfillUserEnvelopeAttachments } from '../../roleWork/channels'
import { livePageByTab } from '../../web/embeddedWebPages'
import type { ChannelStamp } from '../../../agent/types'

function normalizeQuote(raw: unknown): MessageQuote | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const text = typeof r.text === 'string' ? r.text.trim() : ''
  if (!text) return null
  const quote: MessageQuote = { text }
  if (typeof r.start === 'number' && Number.isFinite(r.start)) quote.start = r.start
  if (typeof r.end === 'number' && Number.isFinite(r.end)) quote.end = r.end
  return quote
}

/**
 * One image attachment in a message (the message's own, or one attached by a tool; same shape
 * in both). Recognize only the **complete** entries: id and rel are both required — a half
 * record read back only becomes an unreadable empty image when a request is sent, so drop it
 * on the spot.
 */
function normalizeImage(raw: unknown): MessageImage | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = typeof r.id === 'string' ? r.id : ''
  const rel = typeof r.rel === 'string' ? r.rel : ''
  if (!id || !rel) return null
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  return {
    id,
    rel,
    name: typeof r.name === 'string' ? r.name : '',
    mime: typeof r.mime === 'string' && r.mime ? r.mime : 'image/png',
    bytes: num(r.bytes),
    // Size may be absent: an image attached via the resource library gets only the byte count from the manifest, pixels never measured
    ...(typeof r.width === 'number' && typeof r.height === 'number'
      ? { width: num(r.width), height: num(r.height) }
      : {}),
  }
}

function normalizeImages(raw: unknown): MessageImage[] {
  if (!Array.isArray(raw)) return []
  return raw.map(normalizeImage).filter((img): img is MessageImage => img !== null)
}

/**
 * **File** attachment in a message (see MessageFile in agent/types). Two cases:
 *
 * - Text attachment: uuid + rel pair, body in the resource library, read back by it before
 *   every request (see loadAttachTexts in useAgent). Missing one means it can never be read
 *   back again: that pair is not kept, only name and size — the model at least knows "he
 *   attached something";
 * - Binary attachment: there was no uuid/rel to begin with (bytes are useless to the model, did
 *   not enter the resource library), only name and size.
 *
 * Name is the only required field: an attachment without a name is just an empty box in the
 * bubble.
 */
function normalizeFiles(raw: unknown): MessageFile[] {
  if (!Array.isArray(raw)) return []
  const out: MessageFile[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const r = item as Record<string, unknown>
    const name = typeof r.name === 'string' ? r.name : ''
    if (!name) continue
    const uuid = typeof r.uuid === 'string' ? r.uuid : ''
    const rel = typeof r.rel === 'string' ? r.rel : ''
    out.push({
      name,
      bytes: typeof r.bytes === 'number' && Number.isFinite(r.bytes) ? r.bytes : 0,
      ...(uuid && rel ? { uuid, rel } : {}),
      ...(typeof r.chars === 'number' && Number.isFinite(r.chars) ? { chars: r.chars } : {}),
      ...(r.truncated === true ? { truncated: true } : {}),
      ...(r.binary === true ? { binary: true } : {}),
      ...(typeof r.path === 'string' && r.path ? { path: r.path } : {}),
    })
  }
  return out
}

/**
 * Compaction summary on the conversation (see learn/compact).
 *
 * An empty body does not count: summaryBlock glues the whole passage into context; a
 * summary with no body is worse than none. No tasks (legacy structure, or the model recorded
 * nothing) gets an empty array — both the UI and summaryBlock read it directly.
 */
function normalizeSummary(raw: unknown): ContextSummary | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const text = typeof r.text === 'string' ? r.text : ''
  if (!text.trim()) return undefined
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
  return {
    at: num(r.at),
    text,
    tasks: Array.isArray(r.tasks) ? r.tasks.filter((t): t is string => typeof t === 'string' && !!t.trim()) : [],
    messages: num(r.messages),
    chars: num(r.chars),
    ...(r.pending === true ? { pending: true } : {}),
  }
}

/**
 * In-flight turn marker (see Conversation.inflight in agent/types): when the process is
 * killed it stays on disk, and load recovery interrupts from it. A half-broken one is treated
 * as absent — recovery criteria prefer missing over false-positive.
 */
function normalizeInflight(raw: unknown): Conversation['inflight'] {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  if (typeof r.messageId !== 'string' || !r.messageId) return undefined
  return { messageId: r.messageId, startedAt: typeof r.startedAt === 'number' ? r.startedAt : 0 }
}

function normalizeStrategyDigests(raw: unknown): Conversation['strategyDigests'] {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const role = typeof r.role === 'string' && r.role ? r.role : undefined
  const work = typeof r.work === 'string' && r.work ? r.work : undefined
  if (!role && !work) return undefined
  return { ...(role ? { role } : {}), ...(work ? { work } : {}) }
}

function normalizeStamp(raw: unknown): ChannelStamp | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  if (typeof r.channel !== 'string' || !r.channel) return undefined
  if (r.channel !== 'user' && r.channel !== 'agent' && r.channel !== 'work' && r.channel !== 'group') return undefined
  if (!r.from || !r.to || typeof r.from !== 'object' || typeof r.to !== 'object') return undefined
  if (typeof r.envelopeId !== 'string' || !r.envelopeId) return undefined
  return {
    channel: r.channel,
    from: r.from as ChannelStamp['from'],
    to: r.to as ChannelStamp['to'],
    ts: typeof r.ts === 'number' ? r.ts : Date.now(),
    envelopeId: r.envelopeId,
    ...(typeof r.groupId === 'string' && r.groupId ? { groupId: r.groupId } : {}),
    ...(typeof r.goalId === 'string' && r.goalId ? { goalId: r.goalId } : {}),
  }
}

function normalizePart(raw: unknown): AgentPart | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  // Hop boundary marker (see the hop note in agent/types): must be kept verbatim, otherwise after read-back
  // multi-hop turns degrade to a "whole turn as one" restore, mismatching the structure actually sent before restart
  if (r.type === 'hop') return { type: 'hop' }
  // Prompt-module fragment injected dynamically (prompt-module in agent/types): both key and full text must be kept verbatim —
  // toChatHistory relies on it to resend the user message in place; losing it means that turn's actual send and restore mismatch
  if (r.type === 'prompt-module' && typeof r.key === 'string' && r.key && typeof r.text === 'string') {
    return { type: 'prompt-module', key: r.key, text: r.text }
  }
  if (r.type === 'thinking' && typeof r.text === 'string') return { type: 'thinking', text: r.text }
  if (r.type === 'channel-message' && typeof r.channelId === 'string' && typeof r.text === 'string') {
    return { type: 'channel-message', channelId: r.channelId, text: r.text }
  }
  if (r.type === 'text' && typeof r.text === 'string') return { type: 'text', text: r.text }
  if (r.type === 'notice' && typeof r.text === 'string') {
    return { type: 'notice', level: r.level === 'info' ? 'info' : 'warn', text: r.text }
  }
  if (r.type === 'tool' && typeof r.name === 'string') {
    // Images attached by a tool (res.read viewed an image, ui.screenshot captured one) also restore:
    // they are reassembled in toChatHistory into one image-bearing user message; losing one means that step's
    // history mismatches the previous turn's actual send (the whole prefix cache invalidates)
    const images = normalizeImages(r.images)
    return {
      type: 'tool',
      id: typeof r.id === 'string' ? r.id : '',
      name: r.name,
      args: typeof r.args === 'string' ? r.args : '',
      result: typeof r.result === 'string' ? r.result : '',
      ok: r.ok !== false,
      status: r.status === 'running' || r.status === 'error' ? r.status : 'done',
      // Call-level failure (the api call did not take effect, code itself ran through): lose it, and after restart that step goes back from yellow to red
      ...(r.soft === true ? { soft: true } : {}),
      ...(images.length ? { images } : {}),
    }
  }
  return null
}

/**
 * Token ledger on a message. All fields must be numbers; missing items default to 0; if none
 * present, treat as absent — old conversations (persisted before this field) go this route,
 * and the UI shows no usage.
 */
function normalizeUsage(raw: unknown): MessageUsage | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
  const usage: MessageUsage = {
    contextTokens: num(r.contextTokens),
    contextWindow: num(r.contextWindow),
    totalTokens: num(r.totalTokens),
    outputTokens: num(r.outputTokens),
    cacheReadTokens: num(r.cacheReadTokens),
    cacheMissTokens: num(r.cacheMissTokens),
    estimated: r.estimated === true,
    ...(typeof r.tps === 'number' && Number.isFinite(r.tps) && r.tps > 0 ? { tps: r.tps } : {}),
  }
  return usage.totalTokens || usage.contextTokens ? usage : null
}

/**
 * One conversation. The ownership unit is the goal: new data carries goalId directly; legacy
 * data carries nodeId, converted by "which goal that node belongs to" (a conversation whose
 * node was deleted can only be dropped).
 */
export function normalizeConversation(
  raw: unknown,
  goalIds: Set<string>,
  goalOfNode: (nodeId: string) => string,
): Conversation | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const rawGoalId = typeof r.goalId === 'string' ? r.goalId : ''
  const rawGroupId = typeof r.groupId === 'string' ? r.groupId : ''
  const nodeId = typeof r.nodeId === 'string' ? r.nodeId : ''
  const inferredGoalId = rawGoalId || (nodeId ? goalOfNode(nodeId) : '')
  const goalValid = !!inferredGoalId && goalIds.has(inferredGoalId)
  const groupId = rawGroupId || undefined
  // Unassociated private conversations carry neither goalId nor groupId and stay valid.
  // A legacy conversation pointing at a deleted goal (without a group binding) is dropped as before.
  if (!goalValid && !groupId && inferredGoalId) return null
  const goalId = goalValid ? inferredGoalId : undefined
  // A retired role's session (e.g. the removed dispatcher) has no successor to show it: drop it on
  // load instead of letting the tutor fallback claim it as one of its own conversations.
  if (isRetiredVoiceConversation({ voice: typeof r.voice === 'string' ? r.voice : '', id: typeof r.id === 'string' ? r.id : '' })) {
    return null
  }
  const now = Date.now()
  const summary = normalizeSummary(r.summary)
  const messages: ConversationMessage[] = []
  if (Array.isArray(r.messages)) {
    for (const m of r.messages) {
      if (!m || typeof m !== 'object') continue
      const mr = m as Record<string, unknown>
      if (mr.role !== 'user' && mr.role !== 'assistant') continue
      const parts = Array.isArray(mr.parts)
        ? mr.parts.map(normalizePart).filter((p): p is AgentPart => p !== null)
        : []
      const quote = normalizeQuote(mr.quote)
      const usage = normalizeUsage(mr.usage)
      const images = normalizeImages(mr.images)
      const files = normalizeFiles(mr.files)
      // What this turn delivered (file changes / reference citations): shape pinned, deduped, truncated, see agent/delivery
      const delivery = normalizeDelivery(mr.delivery)
      /*
       * Inactivation holds only against **relative summary**: without a summary (hand-edited away,
       * or the legacy body already gone), this marker is not recognized — otherwise toChatHistory
       * treats the whole history as "already folded into the summary" and sends nothing, and the
       * mentor loses its memory on the spot. One more context spend beats leaving it unable to see
       * anything.
       */
      const retired = !!summary && mr.retired === true
      messages.push({
        id: typeof mr.id === 'string' ? mr.id : crypto.randomUUID(),
        role: mr.role,
        parts,
        ...(usage ? { usage } : {}),
        ...(delivery ? { delivery } : {}),
        ts: typeof mr.ts === 'number' ? mr.ts : now,
        ...(mr.hidden === true ? { hidden: true } : {}),
        /*
         * mark: "which thing" this hidden instruction is (recall / probe / open lecture / compact…).
         * The UI uses it to draw the mentor's own initiated action as a divider bar, and the message
         * locate bar uses it as an anchor (see mark in agent/types) — losing it means "that recall"
         * vanishes from the conversation.
         */
        ...(typeof mr.mark === 'string' && mr.mark ? { mark: mr.mark } : {}),
        /*
         * Workflow startup args: losing them leaves the "args row" empty when the divider bar expands
         * and breaks the arg highlight in the instruction (see wfParams in agent/types and
         * HiddenDivider in MessageBubble).
         */
        ...(mr.wfParams && typeof mr.wfParams === 'object' && !Array.isArray(mr.wfParams)
          ? {
              wfParams: Object.fromEntries(
                Object.entries(mr.wfParams as Record<string, unknown>).filter(
                  (entry): entry is [string, string | number] =>
                    typeof entry[1] === 'string' || typeof entry[1] === 'number',
                ),
              ),
            }
          : {}),
        // Persona instruction marker: losing it makes "has the persona been stated" back to "not stated", appending one every turn
        ...(typeof mr.persona === 'string' && mr.persona ? { persona: mr.persona } : {}),
        // Document format strategy marker (agent/docFormat): same discipline as persona — losing it re-notes every turn
        ...(typeof mr.docFormat === 'string' && mr.docFormat ? { docFormat: mr.docFormat } : {}),
        // Agent strategy summary marker (agent/strategy): switch detection recognizes it; losing it re-notes every turn
        ...(typeof mr.agentStrategy === 'string' && mr.agentStrategy ? { agentStrategy: mr.agentStrategy } : {}),
        ...(mr.userInfo ? { userInfo: true } : {}),
        /*
         * Prompt-module marker (learn/ai/promptModules): losing it makes "has this module been
         * injected" back to "not injected" — after restart, every low-frequency group gets the
         * spec re-noted each use.
         */
        ...(typeof mr.promptModule === 'string' && mr.promptModule ? { promptModule: mr.promptModule } : {}),
        /*
         * Injection category (workflow instruction / prompt injection): losing it makes the UI
         * stuff persona, format, and other prompts back into the divider bar (several at once is an
         * overflowing line). Old sessions missing this field are reverse-inferred from those markers
         * by agent/messageKind, so here it is "carry if present" only.
         */
        ...(mr.inject === 'instruction' || mr.inject === 'prompt' ? { inject: mr.inject } : {}),
        ...(typeof mr.context === 'string' && mr.context ? { context: mr.context } : {}),
        ...(normalizeStamp(mr.channel) ? { channel: normalizeStamp(mr.channel) } : {}),
        ...(quote ? { quote } : {}),
        ...(images.length ? { images } : {}),
        ...(files.length ? { files } : {}),
        /*
         * retired: old messages already folded into the summary. Losing it is not as light as "show a
         * few more": toChatHistory decides what to send by it; all alive means the compacted history
         * is resent in full.
         */
        ...(retired ? { retired: true } : {}),
      })
    }
  }
  const title = typeof r.title === 'string' ? r.title.trim() : ''
  const inflight = normalizeInflight(r.inflight)
  /**
   * work ledger (see agent/work, docs/role-work-architecture.md): work sessions persisted with
   * chat.json. **This is its only load entry** — buildDocs serializes the whole copy fine, but
   * this layer rebuilds field by field; missing it makes work "vanish after restart" (the entry
   * button disappears outright). Normalization includes: a wrong-shape bucket dropped wholesale;
   * leftover "running" from a killed process reset to "interrupted"; legacy subagent buckets
   * migrated to works (see migrateLegacySubagents in roleWork/registry).
   */
  const voice = typeof r.voice === 'string' && r.voice ? r.voice as Conversation['voice'] : 'tutor'
  const convId = typeof r.id === 'string' ? r.id : crypto.randomUUID()
  let channels = normalizeChannels(r.channels, (tabId) => Boolean(livePageByTab(tabId)))
  channels = backfillUserEnvelopeAttachments(channels, messages)
  const works =
    normalizeWorks(r.works, voice ?? 'tutor', convId) ??
    migrateLegacySubagents(
      (r as { subagents?: Parameters<typeof migrateLegacySubagents>[0] }).subagents,
      voice ?? 'tutor',
      convId,
    )
  // Fixed system prompt (see Conversation.systemPrompt in agent/types): carry if present;
  // old data without it need not be filled here — before the next request one is fetched on the spot and persisted (see the fixing logic in useAgent)
  const systemPrompt = typeof r.systemPrompt === 'string' && r.systemPrompt ? r.systemPrompt : undefined
  const strategyDigests = normalizeStrategyDigests(r.strategyDigests)
  const conv: Conversation = {
    id: convId,
    ...(goalId ? { goalId } : {}),
    ...(groupId ? { groupId } : {}),
    messages,
    createdAt: typeof r.createdAt === 'number' ? r.createdAt : now,
    updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : now,
    /*
     * Identity fields must come back verbatim: external agents reuse `voice: tutor`; what
     * distinguishes them is agentId. Previously only `voice` was read here without writing back
     * to Conversation; after restart all external conversations degraded to mentor, and picking
     * an external agent in the roster naturally "cannot be selected".
     */
    ...(voice !== 'tutor' ? { voice } : {}),
    ...(typeof r.agentId === 'string' && r.agentId.trim() ? { agentId: r.agentId } : {}),
    // Title: the model's name, read back as-is; omit this field if absent (UI falls back to "Conversation N")
    ...(title ? { title } : {}),
    ...(summary ? { summary } : {}),
    ...(inflight ? { inflight } : {}),
    ...(channels ? { channels } : {}),
    ...(works ? { works: { sessions: works } } : {}),
    ...(systemPrompt ? { systemPrompt } : {}),
    ...(strategyDigests ? { strategyDigests } : {}),
  }
  /*
   * Do interrupt recovery first, then apply the pending compaction summary: recovered messages
   * that meet an "unfinished compaction" (the summary-writing turn was killed) inactivate along
   * with other old messages — "leave no original message" still holds.
   *
   * A still-pending summary: its writing turn's loop ended before finishing (killed, power
   * loss); apply it in place — it should have run in that turn's finally, and that turn no
   * longer exists. Without applying it, the next finally acts, and then it swallows **later**
   * new messages too, which those sentences are not in the summary.
   */
  const recovered = recoverInterruptedTurn(conv)
  return recovered.summary?.pending ? applyCompaction(recovered).conv : recovered
}

/**
 * Rewriter walking every image reference in a conversation (messages, tool images, channel
 * attachments, work messages).
 *
 * Why it exists: `chat.send` once wrote `moji:static/<uuid>` straight into the message as
 * rel; within the turn it still displayed via the in-memory cache, but after restart the cache
 * is empty and `readUserImage('<uuid>')` cannot read it. On load, bare uuids / stale goal
 * directories are rewritten back to real paths against the resource manifest, so old messages
 * self-heal too.
 *
 * The rewriter returns the original object and the whole entry as-is; only when one image
 * changes does it copy the owning message, avoiding a whole-segment reshuffle.
 */
export function rewriteConversationImages(
  conv: Conversation,
  rewrite: (image: MessageImage) => MessageImage,
): Conversation {
  let changed = false
  const mapImages = (images: MessageImage[] | undefined): MessageImage[] | undefined => {
    if (!images?.length) return images
    let touched = false
    const next = images.map((img) => {
      const out = rewrite(img)
      if (out !== img) touched = true
      return out
    })
    if (!touched) return images
    changed = true
    return next
  }
  const mapParts = (parts: AgentPart[]): AgentPart[] => {
    let touched = false
    const next = parts.map((p) => {
      if (p.type !== 'tool' || !p.images?.length) return p
      const images = mapImages(p.images)
      if (images === p.images) return p
      touched = true
      return { ...p, images }
    })
    return touched ? next : parts
  }
  const mapMessages = (messages: ConversationMessage[]): ConversationMessage[] => {
    let touched = false
    const next = messages.map((m) => {
      const images = mapImages(m.images)
      const parts = mapParts(m.parts)
      if (images === m.images && parts === m.parts) return m
      touched = true
      return { ...m, ...(images ? { images } : {}), parts }
    })
    return touched ? next : messages
  }

  const messages = mapMessages(conv.messages)
  let channels = conv.channels
  if (channels?.length) {
    let touched = false
    const next = channels.map((c) => {
      const images = mapImages(c.attachments?.images)
      if (images === c.attachments?.images) return c
      touched = true
      return { ...c, attachments: { ...c.attachments, images } }
    })
    if (touched) channels = next
  }
  let works = conv.works
  if (works?.sessions.length) {
    let touched = false
    const next = works.sessions.map((w) => {
      const messages = mapMessages(w.messages)
      if (messages === w.messages) return w
      touched = true
      return { ...w, messages }
    })
    if (touched) works = { ...works, sessions: next }
  }

  if (!changed) return conv
  return { ...conv, messages, ...(channels ? { channels } : {}), ...(works ? { works } : {}) }
}

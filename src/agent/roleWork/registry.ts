/**
 * Load normalization and legacy-data migration for role-work.
 *
 * - channels: keep only the latest 200; a whole entry is dropped when its fields are invalid;
 * - works: validate name/id/status/messages; running resets to interrupted after a restart;
 * - legacy Conversation.subagents.sessions → works (name from def.name, system from
 *   def.system, messages/status/rounds kept); legacy delegated sessions (dv:) are filtered at
 *   the session layer and do not enter works.
 */
import type { AgentProfileId } from '../agentProfile'
import type {
  ChannelAsk,
  ChannelSetting,
  ChannelExtra,
  ChannelLink,
  ChannelMessage,
  ChannelPeer,
  ChannelWebPage,
  Conversation,
  ConversationMessage,
  GroupDelegationRecord,
  WorkSession,
  WorkStatus,
} from '../types'
import { normalizeAskForm } from '../sandbox/askForm'
import { normalizeDelivery } from '../delivery'
import { normalizeWorkTask } from '../work/task'
import { normalizeSuggest } from './suggest'
import { normalizeMessageTags } from './messageTags'
import { normalizeChannelInteractive } from './interactive'
import { splitChatText } from '../../lib/chatText'

/** Legacy subagent data (read only during migration; the old shape was removed from the type surface) */
interface LegacySubSession {
  id: string
  defKey: string
  status?: WorkStatus
  runs?: number
  createdAt?: number
  lastActiveAt?: number
  messages?: ConversationMessage[]
  lastDelivery?: string
  lastIssue?: string
}
interface LegacySubBucket {
  sessions?: LegacySubSession[]
  defs?: Array<{ key: string; name?: string; system?: string }>
}

const STATUSES: readonly WorkStatus[] = ['idle', 'running', 'interrupted', 'stopped', 'error']
const CHANNEL_CAP = 200
const ASK_STATUSES = ['pending', 'answered', 'cancelled', 'expired'] as const
const CHANNEL_KINDS: readonly ChannelLink['channel'][] = ['user', 'agent', 'group', 'work']

/** Persistence shape strongly tied to the channel; an unrecognized channel name counts as absent (legacy data defaults to "visible everywhere") */
export function normalizeChannelLink(raw: unknown): ChannelLink | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const l = raw as Partial<ChannelLink>
  if (!CHANNEL_KINDS.includes(l.channel as ChannelLink['channel'])) return undefined
  return {
    channel: l.channel as ChannelLink['channel'],
    ...(typeof l.goalId === 'string' && l.goalId ? { goalId: l.goalId } : {}),
    ...(typeof l.threadId === 'string' && l.threadId ? { threadId: l.threadId } : {}),
    ...(typeof l.threadRootId === 'string' && l.threadRootId ? { threadRootId: l.threadRootId } : {}),
    since: typeof l.since === 'number' && Number.isFinite(l.since) ? l.since : Date.now(),
  }
}

/**
 * Validation of the ask bubble's persisted shape: the form itself must pass normalizeAskForm,
 * otherwise only the body is kept. This is the load entry for "the ask bubble survives a
 * refresh" — early normalizeChannels missed the ask field, so historical forms vanished for
 * no reason after a restart.
 */
function normalizeChannelAsk(raw: unknown): ChannelAsk | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Partial<ChannelAsk>
  if (typeof r.id !== 'string' || !r.id) return undefined
  if (typeof r.expiresAt !== 'number' || !Number.isFinite(r.expiresAt)) return undefined
  if (!ASK_STATUSES.includes(r.status as (typeof ASK_STATUSES)[number])) return undefined
  const parsed = normalizeAskForm(r.form)
  if (!parsed.ok) return undefined
  return {
    id: r.id,
    form: parsed.form,
    expiresAt: r.expiresAt,
    status: r.status as ChannelAsk['status'],
    ...(typeof r.settledAt === 'number' && Number.isFinite(r.settledAt) ? { settledAt: r.settledAt } : {}),
  }
}
const NAME_PATTERN = /^[^\s/\\:*?"<>|]{1,32}$/

/** Group-dispatcher decision persisted on the routed user message (malformed entries are dropped). */
function normalizeGroupDelegation(raw: unknown): GroupDelegationRecord | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const d = raw as Partial<GroupDelegationRecord>
  if (typeof d.agentId !== 'string' || !d.agentId.trim()) return undefined
  const reply = typeof d.reply === 'string' ? d.reply.replace(/\s+/g, ' ').trim().slice(0, 400) : ''
  if (!reply) return undefined
  const contextTokens =
    typeof d.contextTokens === 'number' && Number.isFinite(d.contextTokens)
      ? Math.max(0, Math.round(d.contextTokens))
      : 0
  const contextWindow =
    typeof d.contextWindow === 'number' && Number.isFinite(d.contextWindow) && d.contextWindow > 0
      ? Math.round(d.contextWindow)
      : undefined
  const cacheReadTokens =
    typeof d.cacheReadTokens === 'number' && Number.isFinite(d.cacheReadTokens)
      ? Math.max(0, Math.round(d.cacheReadTokens))
      : undefined
  const inputTokens =
    typeof d.inputTokens === 'number' && Number.isFinite(d.inputTokens) ? Math.max(0, Math.round(d.inputTokens)) : undefined
  return {
    agentId: d.agentId.trim() as GroupDelegationRecord['agentId'],
    ...(typeof d.agentName === 'string' && d.agentName.trim() ? { agentName: d.agentName.trim() } : {}),
    reply,
    contextTokens,
    ...(contextWindow ? { contextWindow } : {}),
    ...(cacheReadTokens !== undefined && inputTokens !== undefined ? { cacheReadTokens, inputTokens } : {}),
    ...(d.compressed === true ? { compressed: true } : {}),
    ts: typeof d.ts === 'number' && Number.isFinite(d.ts) ? d.ts : Date.now(),
  }
}

export function normalizeChannels(
  raw: unknown,
  /** Is this tab still mounted in this session? Without it, `alive` in a loaded log is stale by definition. */
  webAlive?: (tabId: string) => boolean,
): ChannelMessage[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: ChannelMessage[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const m = item as Partial<ChannelMessage>
    if (typeof m.id !== 'string' || !m.id) continue
    if (m.kind !== 'user' && m.kind !== 'agent' && m.kind !== 'work' && m.kind !== 'group') continue
    if (m.direction !== 'in' && m.direction !== 'out') continue
    if (!m.from || !m.to || typeof m.text !== 'string') continue
    // Legacy compatibility: historical messages once stored the detailed version in a separate detail field; on load, fold it into the text separator syntax,
    // afterward both the type and persistence keep only text, avoiding maintaining a second body channel.
    const legacyDetail =
      typeof (m as { detail?: unknown }).detail === 'string' ? (m as { detail: string }).detail.trim() : ''
    const text =
      legacyDetail && !splitChatText(m.text).detail
        ? `${m.text.trimEnd()}\n\n---\n\n${legacyDetail}`
        : m.text
    const ask = normalizeChannelAsk(m.ask)
    const setting = normalizeChannelSetting(m.setting)
    const web = normalizeChannelWeb(m.web, webAlive) ?? legacyPageCardOf(m.id, text)
    const interactive = normalizeChannelInteractive(m.interactive)
    const delivery = normalizeDelivery(m.delivery)
    const suggest = normalizeSuggest(m.suggest)
    const tags = normalizeMessageTags(m.tags)
    const delegation = normalizeGroupDelegation(m.delegation)
    const extra = normalizeChannelExtra(m.extra)
    const mention =
      m.mention && typeof m.mention === 'object' && typeof m.mention.id === 'string' && typeof m.mention.kind === 'string'
        ? m.mention
        : undefined
    // Legacy migration: before 2026-11 the group-chat copy field was named mentions; on read it is merged into cc, and only cc is written afterward.
    const legacyMentions = (m as { mentions?: unknown }).mentions
    const cc: ChannelPeer[] = Array.isArray(m.cc) && m.cc.length
      ? m.cc
      : Array.isArray(legacyMentions)
        ? (legacyMentions as ChannelPeer[])
        : []
    out.push({
      id: m.id,
      kind: m.kind,
      direction: m.direction,
      from: m.from,
      to: m.to,
      text,
      ts: typeof m.ts === 'number' ? m.ts : Date.now(),
      ...(typeof m.title === 'string' && m.title.trim() ? { title: m.title.trim().slice(0, 10) } : {}),
      ...(tags ? { tags } : {}),
      ...(delegation ? { delegation } : {}),
      ...(m.attachments ? { attachments: m.attachments } : {}),
      ...(ask ? { ask } : {}),
      ...(setting ? { setting } : {}),
      ...(web ? { web } : {}),
      ...(interactive ? { interactive } : {}),
      ...(m.quoteMessageId ? { quoteMessageId: m.quoteMessageId } : {}),
      ...(cc.length ? { cc } : {}),
      ...(mention ? { mention } : {}),
      ...(delivery ? { delivery } : {}),
      ...(suggest ? { suggest } : {}),
      ...(extra ? { extra } : {}),
      ...(typeof m.goalId === 'string' && m.goalId ? { goalId: m.goalId } : {}),
      ...(typeof m.threadId === 'string' && m.threadId.includes('>') ? { threadId: m.threadId } : {}),
      ...(typeof m.threadRootId === 'string' && m.threadRootId ? { threadRootId: m.threadRootId } : {}),
      ...(m.auto ? { auto: true } : {}),
      ...(m.silent ? { silent: true } : {}),
    })
  }
  const kept = out.slice(-CHANNEL_CAP)
  return kept.length ? kept : undefined
}

/**
 * A browser page card (`api.browser.open`) written into the channel log.
 *
 * This must survive a reload: unlike `agentSettings` (render-only, never stored), a page is a
 * record of work, and dropping `web` here left an empty message row in the list — no canvas, no
 * screenshot, nothing to click — which read as "the browser message is missing".
 */
function normalizeChannelWeb(
  raw: unknown,
  webAlive?: (tabId: string) => boolean,
): ChannelWebPage | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const w = raw as Partial<ChannelWebPage>
  if (typeof w.url !== 'string' || !w.url.trim()) return undefined
  const handoff = normalizeChannelWebHandoff(w.handoff)
  /*
   * `alive` is a claim about a mounted guest, and guests do not survive a load. Keep the flag only
   * when the caller can still see that tab in this session (switching goals back and forth must not
   * kill a page that is genuinely open); otherwise the card died with the previous session, so it
   * gets a close time — which also parks it at the end of the list instead of letting it snap back
   * to the spot it was opened at.
   */
  const stillMounted = w.alive === true && w.tabId ? Boolean(webAlive?.(w.tabId)) : false
  const closedAt =
    typeof w.closedAt === 'number' && Number.isFinite(w.closedAt)
      ? w.closedAt
      : w.alive === true && !stillMounted
        ? Date.now()
        : undefined
  return {
    url: w.url,
    ...(typeof w.title === 'string' && w.title.trim() ? { title: w.title.trim() } : {}),
    ...(typeof w.tabId === 'string' && w.tabId ? { tabId: w.tabId } : {}),
    ...(typeof w.agentId === 'string' && w.agentId ? { agentId: w.agentId } : {}),
    ...(stillMounted ? { alive: true } : {}),
    ...(w.inTab === true ? { inTab: true } : {}),
    ...(typeof w.shot === 'string' && w.shot ? { shot: w.shot } : {}),
    ...(typeof w.lastShot === 'string' && w.lastShot ? { lastShot: w.lastShot } : {}),
    ...(typeof w.conversationId === 'string' && w.conversationId ? { conversationId: w.conversationId } : {}),
    ...(typeof w.role === 'string' && w.role ? { role: w.role } : {}),
    ...(typeof w.goalId === 'string' && w.goalId ? { goalId: w.goalId } : {}),
    ...(closedAt ? { closedAt } : {}),
    ...(handoff ? { handoff } : {}),
  }
}

/**
 * A page card written back when the normalizer still dropped `web`: only the id survived. The id is
 * `web-page:<scope>:<url>`, so the url can be read back and the card restored as history instead of
 * leaving a blank row in the channel.
 */
function legacyPageCardOf(id: string, text: string): ChannelWebPage | undefined {
  if (text.trim() || !id.startsWith('web-page:')) return undefined
  const rest = id.slice('web-page:'.length)
  if (!rest.startsWith('group:') && !rest.startsWith('role:')) return undefined
  // Conversation ids themselves contain ':' (`cv:<role>:<goal>`), so the url starts at the colon
  // that opens the scheme, not at the first colon after the scope.
  const at = rest.search(/:(?=https?:\/\/)/)
  if (at < 0) return undefined
  const url = rest.slice(at + 1)
  return url ? { url, alive: false } : undefined
}

function normalizeChannelWebHandoff(raw: unknown): ChannelWebPage['handoff'] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const h = raw as Partial<NonNullable<ChannelWebPage['handoff']>>
  if (typeof h.title !== 'string' || typeof h.description !== 'string') return undefined
  const status = h.status === 'done' || h.status === 'cancelled' ? h.status : 'pending'
  return {
    title: h.title,
    description: h.description,
    status,
    requestedAt: typeof h.requestedAt === 'number' && Number.isFinite(h.requestedAt) ? h.requestedAt : Date.now(),
    ...(typeof h.settledAt === 'number' && Number.isFinite(h.settledAt) ? { settledAt: h.settledAt } : {}),
  }
}

/** Setting-change bubble (ChannelSetting): keep only well-formed entries across reloads. */
function normalizeChannelSetting(raw: unknown): ChannelSetting | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const r = raw as Partial<ChannelSetting>
  if (typeof r.id !== 'string' || !r.id) return undefined
  if (typeof r.moduleId !== 'string' || !r.moduleId.trim()) return undefined
  if (typeof r.description !== 'string') return undefined
  if (!r.patch || typeof r.patch !== 'object' || Array.isArray(r.patch)) return undefined
  const status = r.status === 'applied' || r.status === 'failed' ? r.status : 'pending'
  return {
    id: r.id,
    moduleId: r.moduleId.trim(),
    description: r.description,
    patch: { ...(r.patch as Record<string, unknown>) },
    status,
    ...(typeof r.moduleTitle === 'string' && r.moduleTitle.trim() ? { moduleTitle: r.moduleTitle.trim() } : {}),
    ...(typeof r.error === 'string' && r.error ? { error: r.error } : {}),
    ...(typeof r.agentId === 'string' && r.agentId.trim() ? { agentId: r.agentId.trim() } : {}),
  }
}

/** Extra data beyond the body (long tool output attached by host.send) needs its text and title across reloads. */
function normalizeChannelExtra(raw: unknown): ChannelExtra | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const extra = raw as Partial<ChannelExtra>
  if (typeof extra.text !== 'string' || !extra.text.trim()) return undefined
  const format =
    extra.format === 'text' || extra.format === 'markdown' || extra.format === 'json' ? extra.format : undefined
  return {
    text: extra.text,
    ...(typeof extra.title === 'string' && extra.title.trim() ? { title: extra.title } : {}),
    ...(format ? { format } : {}),
  }
}

function normalizeMessage(raw: unknown): ConversationMessage | null {
  if (!raw || typeof raw !== 'object') return null
  const m = raw as Partial<ConversationMessage>
  if (typeof m.id !== 'string' || !m.id) return null
  if (m.role !== 'user' && m.role !== 'assistant') return null
  if (!Array.isArray(m.parts)) return null
  return { ...m, id: m.id, role: m.role, parts: m.parts, ts: typeof m.ts === 'number' ? m.ts : Date.now() } as ConversationMessage
}

export function normalizeWork(raw: unknown, roleId: AgentProfileId, conversationId: string): WorkSession | null {
  if (!raw || typeof raw !== 'object') return null
  const w = raw as Partial<WorkSession>
  if (typeof w.id !== 'string' || !w.id) return null
  const name = typeof w.name === 'string' && NAME_PATTERN.test(w.name.trim()) ? w.name.trim() : ''
  if (!name) return null
  const messages = Array.isArray(w.messages) ? w.messages.map(normalizeMessage).filter((m): m is ConversationMessage => !!m) : []
  const status = STATUSES.includes(w.status as WorkStatus) ? (w.status as WorkStatus) : 'idle'
  const delivery = normalizeDelivery(w.delivery)
  const task = normalizeWorkTask(w.task)
  const link = normalizeChannelLink(w.link)
  return {
    id: w.id,
    name,
    roleId,
    roleConversationId: conversationId,
    ...(typeof w.nodeId === 'string' && w.nodeId.trim() ? { nodeId: w.nodeId.trim() } : {}),
    status: status === 'running' ? 'interrupted' : status,
    runs: typeof w.runs === 'number' ? w.runs : 0,
    createdAt: typeof w.createdAt === 'number' ? w.createdAt : Date.now(),
    lastActiveAt: typeof w.lastActiveAt === 'number' ? w.lastActiveAt : Date.now(),
    runtimeMs: typeof w.runtimeMs === 'number' ? w.runtimeMs : 0,
    systemPrompt: typeof w.systemPrompt === 'string' ? w.systemPrompt : '',
    messages,
    ...(task ? { task } : {}),
    ...(w.lastDelivery ? { lastDelivery: w.lastDelivery } : {}),
    ...(delivery ? { delivery } : {}),
    ...(w.lastIssue ? { lastIssue: w.lastIssue } : {}),
    ...(link ? { link } : {}),
    execTrace: Array.isArray(w.execTrace)
      ? w.execTrace.filter((t) => t && typeof t.title === 'string' && typeof t.at === 'number').slice(-30)
      : [],
  }
}

export function normalizeWorks(raw: unknown, roleId: AgentProfileId, conversationId: string): WorkSession[] | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const sessions = (raw as { sessions?: unknown }).sessions
  if (!Array.isArray(sessions)) return undefined
  const out: WorkSession[] = []
  for (const w of sessions) {
    const normalized = normalizeWork(w, roleId, conversationId)
    if (!normalized) continue
    // The name is unique within a role: when a corrupted on-disk duplicate appears, the later one is dropped (the earlier stays usable)
    if (out.some((x) => x.name === normalized.name)) continue
    out.push(normalized)
  }
  return out.length ? out : undefined
}

/**
 * Legacy subagent session → work. Only sessions migrate, not defs; the system in the old def
 * becomes the work's fixed prompt. The name prefers def.name, falling back to the old key if
 * absent. After migration the `subagents` field is removed by the caller.
 */
export function migrateLegacySubagents(
  bucket: LegacySubBucket | undefined,
  roleId: AgentProfileId,
  conversationId: string,
): WorkSession[] | undefined {
  if (!bucket?.sessions?.length) return undefined
  const defs = new Map(bucket.defs?.map((d) => [d.key, d]) ?? [])
  const out: WorkSession[] = []
  for (const s of bucket.sessions) {
    if (!s.defKey) continue
    const def = defs.get(s.defKey)
    const name = (def?.name || s.defKey || 'work').trim().slice(0, 32)
    if (!name || out.some((w) => w.name === name)) continue
    out.push({
      id: s.id,
      name,
      roleId,
      roleConversationId: conversationId,
      status: s.status === 'running' ? 'interrupted' : s.status ?? 'idle',
      runs: s.runs ?? 0,
      createdAt: s.createdAt ?? Date.now(),
      lastActiveAt: s.lastActiveAt ?? Date.now(),
      runtimeMs: 0,
      systemPrompt: def?.system || '',
      messages: (s.messages ?? []) as ConversationMessage[],
      ...(s.lastDelivery ? { lastDelivery: s.lastDelivery } : {}),
      ...(s.lastIssue ? { lastIssue: s.lastIssue } : {}),
      execTrace: [],
    })
  }
  return out.length ? out : undefined
}

/** Session-layer migration: works take priority; otherwise migrate one from the old subagents */
export function withRoleWorks(conv: Conversation): Conversation {
  if (conv.works) return conv
  const works = migrateLegacySubagents((conv as Conversation & { subagents?: LegacySubBucket }).subagents, (conv.voice ?? 'tutor') as AgentProfileId, conv.id)
  return works ? { ...conv, works: { sessions: works } } : conv
}

/**
 * Tabs of the agent bar (pure logic).
 *
 * The mentor conversation bar changed from "single panel" to "tab strip + one runtime
 * per tab" (see components/agent/AgentTabStrip):
 * - One tab per **goal** (context isolated by goal, see graph/conversations) — opening
 *   a document under a goal opens its mentor tab automatically and brings it forward;
 *   the tab title is the goal's title;
 * - One tab per **work session** — work may run in the background; the tab can be
 *   closed anytime (closing the tab does not stop the task).
 *
 * Only data shapes and pure functions live here: add / remove, activate, close guards,
 * read-back normalization. UI guard data (whether the goal has a document tab open,
 * whether the mentor is running) is computed and passed in by the caller.
 */

import type { AgentTabRef } from './types'
import type { TabCloseMode } from './tabs'

/** Tab id: goal-level `ga:<goalId>:<conversationId>`, work `wa:<workId>`. One goal may hold several conversation tabs */
export function agentTabKey(ref: AgentTabRef): string {
  if (ref.kind === 'goal') {
    return ref.conversationId ? `ga:${ref.goalId}:${ref.conversationId}` : `ga:${ref.goalId}`
  }
  if (ref.kind === 'conv') return 'cv:' + ref.conversationId
  return 'wa:' + ref.workId
}

/** What blocks closing an agent tab: 'none' close freely; 'docs' the document area still has this goal's tab; 'running' the mentor is running */
export type AgentTabCloseBlock = 'none' | 'docs' | 'running'

/**
 * Which goal an agent tab belongs to.
 */
export function agentTabOwner(
  ref: AgentTabRef,
  goalOfConversation: (conversationId: string) => string | null,
): string | null {
  if (ref.kind === 'goal') return ref.goalId
  if (ref.kind === 'conv') return goalOfConversation(ref.conversationId)
  return goalOfConversation(ref.conversationId)
}

/**
 * Which tabs the agent bar should draw right now: **only those under the current goal**.
 *
 * Why filter by goal too: the document area has long been "one set of tabs per goal"
 * (see groups/goals), and the mentor **splits by goal** — three or four goals' mentors
 * sitting on the bar at once, the cost of a misclick is saying this line to another
 * goal. Following the goal keeps switching goal = switching mentor, always consistent.
 *
 * When there is no current goal, none are kept (the empty state then says in the UI
 * itself "open a document, and the mentor arrives").
 */
export function visibleAgentTabs(
  tabs: readonly AgentTabRef[],
  goalId: string | null,
  goalOfConversation: (conversationId: string) => string | null,
): AgentTabRef[] {
  // Direct conversation tabs are goal-independent: they stay visible across goal switches so
  // private chat can switch to any conversation (including a group-used one) at any time.
  return tabs.filter((t) => t.kind === 'conv' || (goalId ? agentTabOwner(t, goalOfConversation) === goalId : false))
}

/**
 * Close guard. Goal-level tabs: cannot close while the document area still has its tab
 * (the mentor is still tutoring something visible); also cannot close before this turn
 * finishes (runtime tabs are closed only after stopping). When both hit, report 'docs':
 * closing the document is the earlier cause. Work tabs **are never blocked**: work
 * keeps running in the background.
 */
export function agentTabCloseBlock(
  ref: AgentTabRef,
  ctx: { hasDocTabs?: boolean; running: boolean },
): AgentTabCloseBlock {
  if (ref.kind === 'work') return 'none'
  if (ctx.running) return 'running'
  return 'none'
}

/** Equality check for a tab's referenced fields: avoid replacing a semantically unchanged object on every retarget. */
function sameAgentTabRef(a: AgentTabRef, b: AgentTabRef): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'goal' && b.kind === 'goal') {
    return a.goalId === b.goalId && a.conversationId === b.conversationId
  }
  if (a.kind === 'conv' && b.kind === 'conv') {
    return a.conversationId === b.conversationId
  }
  return a.kind === 'work' && b.kind === 'work' && a.conversationId === b.conversationId && a.workId === b.workId
}

/**
 * Open (or update) a tab. When already present, **replace in place** (the goal-level
 * tab's conversationId refreshes with the document-area landing), and bring forward
 * per activate; a new tab with no active item at all becomes the active one even if
 * activation is not requested — a lone tab should not pair with an empty panel.
 *
 * When neither the tab nor the active item changes semantically, keep the original
 * array reference; this path is called at high frequency by retargetNode, and a
 * repeated landing must not drag the whole workspace.
 */
export function upsertAgentTab(
  tabs: AgentTabRef[],
  active: string | null,
  ref: AgentTabRef,
  activate: boolean,
): { tabs: AgentTabRef[]; active: string | null } {
  const key = agentTabKey(ref)
  const nextActive = activate ? key : (active ?? key)
  const index = tabs.findIndex((t) => agentTabKey(t) === key)
  if (index >= 0) {
    if (sameAgentTabRef(tabs[index], ref) && active === nextActive) return { tabs, active }
    if (sameAgentTabRef(tabs[index], ref)) return { tabs, active: nextActive }
    const nextTabs = tabs.slice()
    nextTabs[index] = ref
    return { tabs: nextTabs, active: nextActive }
  }
  if (ref.kind === 'goal' && ref.conversationId) {
    const nullIdx = tabs.findIndex((t) => t.kind === 'goal' && t.goalId === ref.goalId && !t.conversationId)
    if (nullIdx >= 0) {
      const nextTabs = tabs.slice()
      nextTabs[nullIdx] = ref
      return { tabs: nextTabs, active: nextActive }
    }
  }
  return { tabs: [...tabs, ref], active: nextActive }
}

/**
 * Close one tab. When closing the active one, activation passes to its **original
 * neighbor** (right first, left if none) — same landing rule as document-area tabs.
 */
export function removeAgentTab(
  tabs: AgentTabRef[],
  active: string | null,
  key: string,
): { tabs: AgentTabRef[]; active: string | null } {
  const idx = tabs.findIndex((t) => agentTabKey(t) === key)
  if (idx < 0) return { tabs, active }
  const next = tabs.filter((t) => agentTabKey(t) !== key)
  if (active !== key) return { tabs: next, active }
  const neighbor = next[Math.min(idx, next.length - 1)]
  return { tabs: next, active: neighbor ? agentTabKey(neighbor) : null }
}

/**
 * Delete goal-level Agent tabs whose documents are gone.
 *
 * Work tabs are deliberately not handled here: work tasks may keep running in the
 * background detached from documents and parent tabs; fixed chat tabs do not live in
 * `tabs` either. A batch document close should only affect the corresponding goal tab.
 */
export function removeAgentTabsOfGoals(
  tabs: AgentTabRef[],
  active: string | null,
  goalIds: ReadonlySet<string>,
): { tabs: AgentTabRef[]; active: string | null } {
  let next = { tabs, active }
  for (const ref of tabs) {
    if (ref.kind === 'goal' && goalIds.has(ref.goalId)) {
      next = removeAgentTab(next.tabs, next.active, agentTabKey(ref))
    }
  }
  return next
}

/** Minimal conversation view used in read-back normalization: only id, ownership, and work session list */
export interface AgentTabConvView {
  id: string
  goalId?: string
  groupId?: string
  works?: { sessions: Array<{ id: string }> } | null
}

/**
 * Read-back normalization: keep only surviving tabs. Goal-level tabs whose goal is
 * gone, and work tabs whose session or work session is gone, drop on the spot; if the
 * conversation stored in a goal-level tab is gone (deleted conversation), fall back to
 * that goal's most recent one — the tab itself must not be lost (its identity is the
 * goal, not a conversation). The active item must be one of the kept tabs, otherwise
 * fall back to the first.
 */
export function normalizeAgentTabs(
  rawTabs: unknown,
  rawActive: unknown,
  ctx: { goals: ReadonlySet<string>; conversations: readonly AgentTabConvView[] },
): { tabs: AgentTabRef[]; active: string | null } {
  const convOf = (id: string): AgentTabConvView | undefined => ctx.conversations.find((c) => c.id === id)
  const latestConvOf = (goalId: string): AgentTabConvView | undefined =>
    [...ctx.conversations].reverse().find((c) => c.goalId === goalId)

  const tabs: AgentTabRef[] = []
  const seen = new Set<string>()
  if (Array.isArray(rawTabs)) {
    for (const raw of rawTabs) {
      if (!raw || typeof raw !== 'object') continue
      const r = raw as Record<string, unknown>
      if (r.kind === 'goal') {
        const goalId = typeof r.goalId === 'string' ? r.goalId : ''
        if (!goalId || !ctx.goals.has(goalId)) continue
        // The stored conversation must still be alive and belong to this goal; if lost, fall back to the goal's most recent one (possibly none → null)
        const convId = typeof r.conversationId === 'string' ? r.conversationId : ''
        const conv = convId ? convOf(convId) : undefined
        const valid = conv && conv.goalId === goalId ? convId : (latestConvOf(goalId)?.id ?? null)
        const tabRef: AgentTabRef = { kind: 'goal', goalId, conversationId: valid }
        const key = agentTabKey(tabRef)
        if (seen.has(key)) continue
        seen.add(key)
        tabs.push(tabRef)
      } else if (r.kind === 'conv') {
        const conversationId = typeof r.conversationId === 'string' ? r.conversationId : ''
        if (!conversationId || !convOf(conversationId)) continue
        const tabRef: AgentTabRef = { kind: 'conv', conversationId }
        const key = agentTabKey(tabRef)
        if (seen.has(key)) continue
        seen.add(key)
        tabs.push(tabRef)
      } else if (r.kind === 'work') {
        const conversationId = typeof r.conversationId === 'string' ? r.conversationId : ''
        const workId = typeof r.workId === 'string' ? r.workId : ''
        if (!conversationId || !workId || seen.has('wa:' + workId)) continue
        const conv = convOf(conversationId)
        if (!conv?.works?.sessions.some((s) => s.id === workId)) continue
        seen.add('wa:' + workId)
        tabs.push({ kind: 'work', conversationId, workId })
      }
    }
  }
  const active =
    typeof rawActive === 'string' && tabs.some((t) => agentTabKey(t) === rawActive)
      ? rawActive
      : typeof rawActive === 'string' &&
            rawActive.startsWith('ga:') &&
            tabs.find((t) => t.kind === 'goal' && t.goalId === rawActive.slice(3).split(':')[0])
          ? agentTabKey(tabs.find((t) => t.kind === 'goal' && t.goalId === rawActive.slice(3).split(':')[0])!)
          : (tabs[0] ? agentTabKey(tabs[0]) : null)
  return { tabs, active }
}

/**
 * Write the normalized / deleted tab state back to store (pure-function version):
 * when agentTabs / agentActiveTab are unchanged, return the original store object — a
 * path like retargetNode that "is called often and usually does nothing" should not
 * gain a change round from it.
 */
export function withAgentTabs<S extends { agentTabs?: AgentTabRef[]; agentActiveTab?: string | null }>(
  store: S,
  tabs: AgentTabRef[],
  active: string | null,
): S {
  const prevTabs = store.agentTabs ?? []
  const prevActive = store.agentActiveTab ?? null
  if (prevTabs === tabs && prevActive === active) return store
  return { ...store, agentTabs: tabs, agentActiveTab: active }
}

/**
 * Drag sorting: reorder by the new tab-key order. Only order moves, not activation —
 * dragging is "move this item to another position", not "switch to this item". Tabs
 * not covered by keys (concurrent change) append after in original order; when the
 * count does not match, return as-is (the drag snapshot is stale, this one does not
 * count).
 */
export function reorderAgentTabs(tabs: AgentTabRef[], keys: string[]): AgentTabRef[] {
  if (keys.length !== tabs.length) return tabs
  const byKey = new Map(tabs.map((t) => [agentTabKey(t), t] as const))
  const next: AgentTabRef[] = []
  for (const k of keys) {
    const t = byKey.get(k)
    if (!t) return tabs
    next.push(t)
  }
  return next
}

/**
 * Tab keys for the right-click "close a batch by position" menu (same position
 * semantics as document-area closeTabs, see TabCloseMode in learn/tabs). **Compute the
 * list only, do not touch state**: each listed tab still passes the close guard (open
 * document area / running ones are blocked); block and close both happen in the
 * caller.
 */
export function agentTabCloseSet(tabs: AgentTabRef[], key: string, mode: TabCloseMode): string[] {
  const keys = tabs.map(agentTabKey)
  const idx = keys.indexOf(key)
  if (idx < 0) return []
  if (mode === 'all') return keys
  if (mode === 'self' || mode === 'force') return [key]
  if (mode === 'left') return keys.slice(0, idx)
  if (mode === 'right') return keys.slice(idx + 1)
  return keys.filter((k) => k !== key)
}

/**
 * Append a sequence number to duplicated tab titles:
 * - If the original title carries a "(task)" marker, the number goes before
 *   "(task)" (e.g. "Computer Networks (task)" → "Computer Networks 1 (task)");
 * - If the original title ends in a digit, append "(n)" to avoid glued-digit
 *   confusion (e.g. "Goal 2" → "Goal 2 (1)");
 * - Otherwise append " n" directly (e.g. "Computer Networks" → "Computer Networks 1").
 */
export function formatDisambiguatedTitle(raw: string, index: number): string {
  const trimmed = raw.trim()
  const taskSuffixMatch = trimmed.match(/\s*\((task)\)$/i)
  if (taskSuffixMatch) {
    const base = trimmed.slice(0, taskSuffixMatch.index).trim()
    if (/\d$/.test(base)) {
      return `${base} (${index}) (task)`
    }
    return `${base} ${index} (task)`
  }
  if (/\d$/.test(trimmed)) {
    return `${trimmed} (${index})`
  }
  return `${trimmed} ${index}`
}

/**
 * Tab title dedup and auto-numbering:
 * walk the visible tab list, count occurrences of each base title.
 * - A title appearing once stays as-is (no number);
 * - Repeated titles (duplicates) are numbered left to right in occurrence order: 1,
 *   2, ...
 * Returns a Map of key → final display title.
 */
export function disambiguateTabTitles<T>(
  tabs: readonly T[],
  keyOf: (t: T) => string,
  titleOf: (t: T) => string,
): Map<string, string> {
  const counts = new Map<string, number>()
  for (const t of tabs) {
    const raw = titleOf(t)
    counts.set(raw, (counts.get(raw) ?? 0) + 1)
  }

  const seen = new Map<string, number>()
  const out = new Map<string, string>()
  for (const t of tabs) {
    const key = keyOf(t)
    const raw = titleOf(t)
    const total = counts.get(raw) ?? 0
    if (total <= 1) {
      out.set(key, raw)
    } else {
      const idx = (seen.get(raw) ?? 0) + 1
      seen.set(raw, idx)
      out.set(key, formatDisambiguatedTitle(raw, idx))
    }
  }
  return out
}

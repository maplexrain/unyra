/**
 * This file owns: **goal tab ownership** — which tabs belong to which goal (or to
 * 'public').
 *
 * Origin: clicking a goal node in the resource explorer used to open that node's
 * teaching doc; the page's tab bar was one flat list, everyone's open tabs mixed in.
 * Now it is 'open a goal = switch to its tab group': tabs belonging to this goal
 * (nodes at **any level**) are recorded under it; switching goals only swaps which
 * tabs are visible. Public tabs (settings, super-tutor settings, external file …)
 * stay on the bar throughout.
 *
 * Why ownership is kept in a separate table rather than grown on DocGroup: grouping
 * is **layout** (which pane, how arranged); ownership is **content** (which goal
 * this document serves). The two cross over — the user can drag a goal's document
 * into another pane, and that pane may still mix tabs from two or three goals.
 * Hanging ownership on a pane means moving it along every tab drag; one slip is 'the
 * document ended up under another goal'.
 *
 * The ownership key is the **goal id** (non-null goals go under `PUBLIC`): so
 * 'switch to a goal and see only its tabs' is one filter. All pure functions, pinned
 * by unit tests (see tests/goalTabs.test.ts).
 */

import type { LearnTab, TabRef } from '../types'
import { KNOWLEDGE_TAB_ID, SETTINGS_TAB_ID } from '../tabs'
import type { DocWorkspace } from './types'

/** Tabs belonging to no goal (settings / usage / web / local file …) are recorded under this key */
export const PUBLIC_OWNER = ''

/** 'Goal -> tab ids under it'; key `PUBLIC_OWNER` = public tabs */
export type TabOwners = Record<string, string[]>

/**
 * Which goal a tab belongs to.
 *
 * The criterion is the goal of the node the tab **points to** — exactly what the
 * requirements say: 'opening a document/file at any level under the current goal is
 * recorded by the tab group'. Teaching docs, notes, superdocs, paper copies: as
 * long as that node is in the goal's tree, they count as this goal's.
 *
 * Outline tabs follow the same rule by node: the nodeId of `{kind:'outline',
 * nodeId}` is the goal root node, so the 'Java intro outline' naturally belongs to
 * Java intro. Later a goal shows one outline (see that sidebar refactor); this
 * criterion needs no change.
 *
 * What has nowhere to belong (settings, usage, web, local file, guard context, focus
 * report, new-goal page) all go to `PUBLIC_OWNER` — they belong to no goal and should
 * stay visible when switching goals.
 */
export function refOwner(ref: TabRef, goalOfNode: (nodeId: string) => string | null): string {
  switch (ref.kind) {
    case 'teach':
    case 'note':
    case 'super':
    case 'exam':
    case 'ws':
      return goalOfNode(ref.nodeId) ?? PUBLIC_OWNER
    case 'outline':
      // Structure tabs group by node; goal-level anchors carry goalId themselves
      return (ref as { goalId?: string }).goalId ?? goalOfNode(ref.nodeId) ?? ref.nodeId ?? PUBLIC_OWNER
    // A memory tab is already 'one per goal' (see tabs's `m:` + goalId); ownership is copied directly
    case 'mind':
      return ref.goalId
    case 'agentTeam':
      return ref.goalId ?? PUBLIC_OWNER
    // A video tab bound to a goal (binding created by the video node; ref.goalId resolved and written on open):
    // follows that goal's group — collapses away when switching, and closes together with the whole group when the anchor outline closes.
    // An unbound video is a public tab (not attached to any goal)
    case 'video':
    case 'web':
      return ref.goalId ?? PUBLIC_OWNER
    // Local tab opened by a file node: follows the goal if it has goalId; one the user opens directly from the explorer
    // external file has no goalId / fileNodeId, stays a public tab.
    case 'local':
      return ref.goalId ?? (ref.fileNodeId ? (goalOfNode(ref.fileNodeId) ?? PUBLIC_OWNER) : PUBLIC_OWNER)
    default:
      return PUBLIC_OWNER
  }
}

/**
 * Which tabs to show currently.
 *
 * Rule: **public tabs + current goal's tabs**. With no active goal (no goal at all /
 * goal library cleared), only public tabs remain — consistent with 'open the app
 * and see the settings page or new-goal page first'.
 *
 * The incoming `tabs` are already in **layout order** (see allTabs); filtering only
 * keeps order intact, no re-sort. Tabs not registered in the ownership table count
 * as the current goal: so when a new tab type is added and registration forgotten, it
 * still does not vanish from the bar (better to show one extra than let the user
 * think the document is lost).
 *
 * `pinned` is the **split-screen fallback**: whatever pane is viewing (see
 * activeIdsOf) is kept, even if it belongs to another goal. Viewing one goal in
 * each half is the normal split case, while 'body in view but its tab not on the
 * bar' is the hardest state to explain — the user thinks the document is lost, let
 * alone that there is no way to click back. The kept ones are ordered after the
 * current-goal batch by focusTabsInGroup.
 */
export function visibleTabs(
  tabs: readonly LearnTab[],
  owners: TabOwners | undefined,
  goalId: string | null,
  pinned?: ReadonlySet<string>,
): LearnTab[] {
  if (!owners) return [...tabs]
  const gid = goalId ?? PUBLIC_OWNER
  // Switching tab groups no longer filters out non-goal tabs: show only tabs belonging to the current goal's tab group;
  // but the settings page is a globally pinned tab, passed through separately below (otherwise it would be filtered to 'auto-close' when switching to a goal tab).
  const wanted = new Set(owners[gid] ?? [])
  const out: LearnTab[] = []
  for (const tab of tabs) {
    // The settings page is a globally pinned tab: even if the ownership table is dirty it must not be hidden
    if (tab.ref.kind === 'settings') {
      out.push(tab)
      continue
    }
    // Public tabs are always present (the user reported 2026-12-02 'some tabs auto-close when switching tabs' — this is that):
    // plugin pages, single-agent settings pages, web / video / free-floating notes with no goal ownership, registered under
    // PUBLIC_OWNER — they follow the person, not the goal. Originally only the settings page was passed through separately, so
    // as long as one goal was open, this whole batch vanished from the bar; the tab entities still live in groups,
    // but the user sees 'it closed by itself'.
    if (knownOwner(owners, tab.id) === PUBLIC_OWNER) {
      out.push(tab)
      continue
    }
    // Some pane is viewing it: ignore ownership (reason in the pinned note above)
    if (pinned?.has(tab.id)) {
      out.push(tab)
      continue
    }
    // Never registered: count it as belonging to the current goal (better to show one extra than let the user think the document is lost)
    if (knownOwner(owners, tab.id) === null) {
      out.push(tab)
      continue
    }
    if (wanted.has(tab.id)) out.push(tab)
  }
  return out
}

/** Which goal this tab is currently recorded under; null when never registered */
function knownOwner(owners: TabOwners, tabId: string): string | null {
  return ownerOfTab(owners, tabId)
}

/**
 * Which goal this tab is recorded under right now; null when never registered.
 *
 * The display layer falls back to current goal for unregistered tabs (see
 * visibleTabs); the landing-point selection follows the same fallback — so the
 * criterion reads the **ownership table**, not a refOwner computed on the fly: the
 * table is the sole basis for display filtering, and the landing point must follow
 * the table to avoid 'landing computed visible but the bar not drawing it'.
 */
export function ownerOfTab(owners: TabOwners | undefined, tabId: string): string | null {
  for (const [owner, ids] of Object.entries(owners ?? {})) if (ids.includes(tabId)) return owner
  return null
}

/**
 * Whether this tab currently serves 'the current goal' (refOwner criterion + matches
 * the current goal).
 *
 * The **follow gate** for tab-close landing (see useDocSaveFlow's applyClose): if
 * the landing point is this goal's tab, the current node/conversation follows it;
 * public tabs do not follow (existing convention — 'switch from a knowledge point
 * to a disk file', coming back should still be at the original knowledge point);
 * **another goal's tab must not be followed** — following it flips activeGoalId,
 * swapping the whole bar to another set on the spot, looking like 'the whole group
 * was closed'.
 */
export function servesGoal(
  ref: TabRef,
  goalOfNode: (nodeId: string) => string | null,
  goalId: string | null,
): boolean {
  return goalId !== null && refOwner(ref, goalOfNode) === goalId
}

/** List of tab ids under one goal (empty when never registered) */
export function tabsOf(owners: TabOwners | undefined, goalId: string): string[] {
  return owners?.[goalId] ?? []
}

/**
 * Whether this tab currently belongs on the 'current goal + public' set on the bar.
 *
 * **The input must be the table completed by `reconcileOwners`** (that is how the
 * render layer gets it). After completion every tab has an owner: unregistered tabs
 * are assigned to their real goal by `refOwner`, and other goals' are hidden by the
 * bar. So here, on 'not found in table', one cannot fall back to 'visible' — that
 * is exactly the source of 'close the current tab, the landing point lands on a
 * tab invisible on the bar, and the body swaps to it on the spot'. When there is no
 * ownership table (legacy save), the whole table does not exist; only then fall back
 * to 'all visible', aligned with visibleTabs's `if (!owners)`.
 */
export function isTabVisibleForGoal(
  owners: TabOwners | undefined,
  tabId: string,
  goalId: string | null,
): boolean {
  if (!owners) return true
  const gid = goalId ?? PUBLIC_OWNER
  const owner = ownerOfTab(owners, tabId)
  return owner === gid || owner === PUBLIC_OWNER
}

/**
 * Register one tab under a goal (if already registered elsewhere, remove first — a
 * tab belongs to one goal only).
 *
 * Ordering semantics: newly registered **goes to the end**. A newly opened tab is
 * always at the end, consistent with open time.
 */
export function claimTab(owners: TabOwners | undefined, owner: string, tabId: string): TabOwners {
  // Settings page and knowledge base are globally pinned app pages (always fixed, survive goal switching); ownership is always public, unaffected by the owner passed at the call site
  const effective = tabId === SETTINGS_TAB_ID || tabId === KNOWLEDGE_TAB_ID ? PUBLIC_OWNER : owner
  const base = dropTab(owners, tabId)
  const list = base[effective] ?? []
  if (list.includes(tabId)) return base
  return { ...base, [effective]: [...list, tabId] }
}

/** Remove one tab from the ownership table (on tab close, or when it defects elsewhere) */
export function dropTab(owners: TabOwners | undefined, tabId: string): TabOwners {
  if (!owners) return {}
  const out: TabOwners = {}
  for (const [owner, ids] of Object.entries(owners)) {
    const rest = ids.filter((id) => id !== tabId)
    if (rest.length > 0) out[owner] = rest
  }
  return out
}

/** Batch remove (when closing a whole tab group) */
export function dropTabs(owners: TabOwners | undefined, tabIds: readonly string[]): TabOwners {
  const gone = new Set(tabIds)
  let out = owners ?? {}
  for (const id of gone) out = dropTab(out, id)
  return out
}

/**
 * Sweep away **tabs that no longer exist** in the ownership table, and fill in
 * ownership for **unregistered** tabs.
 *
 * Both are done, in opposite directions:
 * - sweep the old: after a tab closes its row stays; switching to that goal shows a
 *   string of empty ids (harmless but grows dirtier);
 * - fill the new: legacy state.json has no this table at all (first upgrade to this
 *   version); without filling, every tab is judged 'unregistered -> belongs to
 *   current goal', and switching a goal once makes them vanish collectively,
 *   reappearing on switching back — scarier than not upgrading.
 *
 * Filling computes with `refOwner` on the fly (the tab carries its nodeId; the
 * criterion is determinate), so 'upgrade = correct': legacy users open the app and
 * tab ownership is already split by current goal.
 */
export function reconcileOwners(
  owners: TabOwners | undefined,
  tabs: readonly LearnTab[],
  goalOfNode: (nodeId: string) => string | null,
  activeGoalId?: string | null,
): TabOwners {
  const live = new Set(tabs.map((t) => t.id))
  const tabById = new Map(tabs.map((t) => [t.id, t] as const))
  const out: TabOwners = {}
  const seen = new Set<string>()
  /** Ownership corrected (returns desired owner): when registration and derivation disagree, derivation wins */
  let changed = false
  for (const [owner, ids] of Object.entries(owners ?? {})) {
    const kept: string[] = []
    for (const id of ids) {
      // Remove ones that no longer exist; if the same tab is repeatedly registered under multiple goals, only the first counts
      if (!live.has(id) || seen.has(id)) continue
      seen.add(id)
      // Settings page and knowledge base must always be public; legacy versions once recorded them under the current goal by mistake, corrected together.
      const ref = tabById.get(id)?.ref
      if (ref?.kind === 'settings' || ref?.kind === 'knowledge') {
        if (owner !== PUBLIC_OWNER) {
          out[PUBLIC_OWNER] = [...(out[PUBLIC_OWNER] ?? []), id]
          changed = true
          continue
        }
      }
      kept.push(id)
    }
    if (kept.length > 0) out[owner] = kept
  }
  // Fill unregistered ones: append by tab **appearance order**, preferring to fall into a specific goal or the current active goal
  for (const tab of tabs) {
    if (seen.has(tab.id)) continue
    const derived = refOwner(tab.ref, goalOfNode)
    // Settings page and knowledge base stay public; other unowned tabs follow the current goal (otherwise invisible on goal switch)
    const owner =
      tab.ref.kind === 'settings' || tab.ref.kind === 'knowledge'
        ? PUBLIC_OWNER
        : derived !== PUBLIC_OWNER
          ? derived
          : activeGoalId || PUBLIC_OWNER
    out[owner] = [...(out[owner] ?? []), tab.id]
    seen.add(tab.id)
    changed = true
  }
  return changed || Object.keys(out).length !== Object.keys(owners ?? {}).length ? out : (owners ?? {})
}

/**
 * Order a group of tabs as 'current-goal ones first, public after'.
 *
 * This is how the requirements' original order came about: `Java intro outline
 * Settings Super-tutor settings external file.txt` — the goal's own tabs lead (see
 * 'what am I learning' at a glance), public ones (settings, external file) follow
 * keeping their original relative order. Within a segment, order by the sequence
 * `preferred` gives (preferred is the original tab-bar order), so opening a new
 * document just inserts one into the front segment; unmoved tabs do not jump.
 *
 * Those brought in by the split-screen fallback (belong to another goal but some
 * pane is viewing, see visibleTabs's pinned) land in the back segment: they are
 * not 'what I am learning', but 'what the other half still has open'.
 */
export function focusTabsInGroup(
  tabs: readonly LearnTab[],
  owners: TabOwners | undefined,
  goalId: string | null,
): LearnTab[] {
  if (!owners) return [...tabs]
  const mine = new Set(owners[goalId ?? PUBLIC_OWNER] ?? [])
  const own: LearnTab[] = []
  const rest: LearnTab[] = []
  for (const tab of tabs) {
    if (knownOwner(owners, tab.id) === null || mine.has(tab.id)) own.push(tab)
    else rest.push(tab)
  }
  return [...own, ...rest]
}

/**
 * The goal an agent tab carries itself (`agentTeam` / `mind`).
 *
 * Only these two tab kinds are where 'the tab itself is an entry to some goal':
 * which conversation segment shows in the page is decided entirely by its bound goal
 * (see AgentTeamPage -> AgentSlot's tabGoalId); other tabs (teaching doc, note, web
 * …) relate to a goal as 'which goal the node belongs to', not as an entry.
 */
export function agentPageGoalOf(ref: TabRef | null | undefined): string | null {
  if (!ref) return null
  if (ref.kind === 'agentTeam' || ref.kind === 'mind') return ref.goalId ?? null
  return null
}

/**
 * If this screen in view is an **agent page**, its bound goal (otherwise null).
 *
 * Why a separate 'read' convention: conversations inside an agent page are
 * bucketed by the goal bound to the tab (AgentTeamPage -> AgentSlot's tabGoalId),
 * while explorer, top bar, and tab bar used to read only `store.activeGoalId`. The
 * write entry (open / activate / close landing) is already aligned in goalToFollow;
 * here a **read-time fallback** layer is added: should some legacy path or save
 * write activeGoalId crookedly, the UI will not show 'page chatting a, explorer lit
 * on b' — both sides recognize the agent page in view.
 */
export function goalOfAgentPageInView(docs: DocWorkspace | undefined | null): string | null {
  if (!docs) return null
  const group = docs.groups.find((g) => g.id === docs.focus) ?? docs.groups[0]
  if (!group) return null
  const tab = group.tabs.find((t) => t.id === group.active)
  return agentPageGoalOf(tab?.ref)
}

/**
 * When landing / activating a tab, which goal `activeGoalId` should switch to (null
 * when no switch needed).
 *
 * Origin (state fork bug): two goals a, b; person on b. Click delivery to open a's
 * document; after the document-area pane closes, the landing point happens to rest
 * on **a's agent tab**. The landing logic used to recognize only 'node-type tabs' —
 * the agent tab has no nodeId, so `activeGoalId` stayed on b. The same landing then
 * wrote two sets of 'current goal': the agent panel buckets conversation by the
 * tab's bound a, while explorer / top bar / tab bar say b by `store.activeGoalId` —
 * page chatting a, explorer lit on b.
 *
 * One criterion: since the landing point is the screen in view, its bound goal is
 * the current goal. Conversely it applies only on **agent-type tabs** — another
 * goal's node tab does not follow (existing convention, see servesGoal); following
 * swaps the whole bar to another set, looking like 'the whole group was closed'.
 */
export function goalToFollow(ref: TabRef | null | undefined, activeGoalId: string | null): string | null {
  const goalId = agentPageGoalOf(ref)
  return goalId && goalId !== activeGoalId ? goalId : null
}

/**
 * The new workspace copy carrying the ownership table (immutable update;
 * `DocWorkspace.tabOwners` is an optional field). With an empty table this field is
 * not attached (no empty shell left for state.json).
 */
export function withOwners(docs: DocWorkspace, owners: TabOwners | undefined): DocWorkspace {
  if (!owners || Object.keys(owners).length === 0) {
    if (docs.tabOwners === undefined) return docs
    const { tabOwners: _drop, ...rest } = docs
    return rest
  }
  return { ...docs, tabOwners: owners }
}

/**
 * Tabs **still open** under a goal (for collecting when closing the whole group).
 *
 * Criterion same source as refOwner: those registered under this goal are collected
 * per the table; unregistered but computed on the tab to be it are collected too
 * (when some entry bypassed claimTab, unload must not leave it in the pane). The
 * incoming `tabs` are already in layout order (see allTabs); the collected order is
 * that.
 */
export function goalTabsOf(
  owners: TabOwners | undefined,
  tabs: readonly LearnTab[],
  goalOfNode: (nodeId: string) => string | null,
  goalId: string,
): LearnTab[] {
  const out: LearnTab[] = []
  for (const tab of tabs) {
    const known = ownerOfTab(owners, tab.id)
    if (known === goalId || (known === null && refOwner(tab.ref, goalOfNode) === goalId)) out.push(tab)
  }
  return out
}

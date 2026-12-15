/*
 * Pure helper layer for useDocSaveFlow: computations that do not depend on React state — disk
 * paths, tab ownership, conflict table. Extracted so the save/close flow itself stays in the hook,
 * without pushing one file past the size line.
 */

import type { Dispatch, SetStateAction } from 'react'
import type { LearnStore, LearnTab, TabRef } from '../../../learn/types'
import {
  closeTabs,
  isBlankTab,
  makeBlankTab,
  tabNodeId,
  type TabCloseMode,
} from '../../../learn/tabs'
import { nodeById } from '../../../learn/v4/view'
import {
  activateIn,
  allTabs,
  closeIn,
  dropTabs,
  focusedGroup,
  goalToFollow,
  groupOf,
  isAnchorOutline,
  isTabVisibleForGoal,
  reconcileOwners,
  servesGoal,
  unloadAnchoredGroups,
  withDocs,
  withOwners,
} from '../../../learn/groups'
import { userAbsPath } from '../../../lib/storage'
import { wsRelOfTab } from '../../../learn/workspace'

/** Disk absolute path a tab points to: local external file = its own path; workspace internal file = derived from the node workspace and converted. */
export function diskPathOf(store: LearnStore, ref: TabRef): string | null {
  if (ref.kind === 'local') return ref.path
  if (ref.kind === 'ws') {
    const rel = wsRelOfTab(store, ref)
    return rel ? userAbsPath(rel) : null
  }
  return null
}

/** Capabilities and ready-derived values the host hands to the save / close flow. */
export interface DocSaveFlowDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  /** Persist the store immediately (bypass the 500ms debounce), see useLearnStore. */
  flush: () => void | Promise<void>
  /** After the landing spot changes, follow the 'current node / session' over (see retargetNode in LearnWorkspace). */
  retargetNode: (s: LearnStore, nodeId: string) => LearnStore
  /**
   * When the landing spot sits on **another target's agent tab**, follow the 'current goal /
   * session' over (see retargetGoal in LearnWorkspace; switch goal only, do not move the tab, see
   * applyClose's note).
   */
  retargetGoal: (s: LearnStore, goalId: string) => LearnStore
  /** Paper-copy tab title (the dedup of tab names reads it, see examTabTitle in LearnWorkspace). */
  examTabTitle: (examId: string, attemptId: string) => string | undefined
  /** All tabs (in layout order): the open local-file list and conflict validity are computed from it. */
  tabs: LearnTab[]
  /** Draft store (store.drafts): the single criterion for 'does this tab have unsaved changes'. */
  drafts: LearnStore['drafts']
  setDocSaving: (v: boolean) => void
  setDocSaveError: (v: string | undefined) => void
  setLocalSaved: Dispatch<SetStateAction<{ path: string; text: string } | null>>
  /** Title of the focused slot's document (the save-success toast says 'saved '…''). */
  docTitle: string
  /** After the document area 'close all', delete goal tutor tabs with no active document; sub-agents are kept by the caller. */
  onGoalsClosed?: (store: LearnStore, goalIds: readonly string[]) => LearnStore
  onToast: (msg: string) => void
}

/**
 * saveTab result: the new-file path goes through a Save As dialog; pressing 'cancel' there is
 * neither a failure nor may it ever count as 'saved'.
 */
export type SaveTabResult =
  | { ok: true }
  | { ok: false; canceled: true }
  | { ok: false; error: string }

/** Valid conflict table for local files with 'draft + externally changed': conflicts with no draft sync directly externally and do not count. */
export function localConflictsOf(
  store: LearnStore,
  rawConflicts: Record<string, true>,
  tabs: LearnTab[],
  drafts: LearnStore['drafts'],
): Record<string, true> {
  const out: Record<string, true> = {}
  for (const p of Object.keys(rawConflicts)) {
    const tab = tabs.find((t) => diskPathOf(store, t.ref) === p)
    if (tab && drafts[tab.id] !== undefined) out[p] = true
  }
  return out
}

/** Which goal a node belongs to; when the node itself is a goal, return itself. */
export function goalOfNodeInStore(store: LearnStore, nodeId: string): string | null {
  return nodeById(store, nodeId)?.goalId ?? (store.goals.some((g) => g.id === nodeId) ? nodeId : null)
}

/** 'Goal → root node': the second hop of the group-anchor criterion (see isAnchorOutline in groups/tabs). */
export function rootNodeOfGoal(store: LearnStore, goalId: string): string | null {
  const g = store.goals.find((x) => x.id === goalId)
  return g ? g.rootNodeId || g.id : null
}

/** Which goal a tab reference belongs to. */
export function goalOfTabRef(store: LearnStore, ref: TabRef): string | null {
  if (ref.kind === 'mind' || ref.kind === 'agentTeam') return ref.goalId ?? null
  if (ref.kind === 'outline') {
    const oRef = ref as { kind: 'outline'; nodeId: string; goalId?: string }
    if (oRef.goalId) return oRef.goalId
    const g = store.goals.find((item) => item.id === oRef.nodeId || item.rootNodeId === oRef.nodeId)
    if (g) return g.id
  }
  if (ref.kind === 'video' && ref.goalId) return ref.goalId
  const nodeId = tabNodeId(ref)
  return nodeId ? goalOfNodeInStore(store, nodeId) : null
}

export function goalOfTabInStore(store: LearnStore, tab: LearnTab): string | null {
  return goalOfTabRef(store, tab.ref)
}

/** Open local / workspace internal file tabs: the file list the main process watches. */
export function openLocalPathsOf(store: LearnStore, tabs: LearnTab[]): string[] {
  return tabs.flatMap((tab) => {
    const path = diskPathOf(store, tab.ref)
    return path ? [path] : []
  })
}

/** Whether the close landing spot is visible on the tab bar: the structure page does not participate in landing. */
export function isVisibleCloseTarget(
  store: LearnStore,
  owners: Parameters<typeof isTabVisibleForGoal>[0],
  tab: LearnTab,
): boolean {
  return tab.ref.kind !== 'outline' && isTabVisibleForGoal(owners, tab.id, store.activeGoalId)
}

export interface CloseInStoreDeps {
  retargetNode: (s: LearnStore, nodeId: string) => LearnStore
  retargetGoal: (s: LearnStore, goalId: string) => LearnStore
  onGoalsClosed?: (store: LearnStore, goalIds: readonly string[]) => LearnStore
}

/**
 * The body of the close action: closeIn computes the landing spot (that slot collapsed or switched
 * its active item), and node/session follow the new landing.
 *
 * The 'landing spot' must be read again **after closing**: if that slot emptied, it was collapsed
 * (see dropEmpties in groups); what matters then is what the slot taking focus shows, not a group
 * that no longer exists.
 *
 * Pure function extracted here; the render-layer hook only writes the result back to the store.
 */
export function closeInStore(
  store: LearnStore,
  group: string,
  id: string,
  mode: TabCloseMode,
  closingIds: string[] | undefined,
  deps: CloseInStoreDeps,
): LearnStore {
  const s = store
  const beforeGroup = groupOf(s.docArea, group)
  const beforeTabs = allTabs(s.docArea)
  /*
   * Reverse sync has two triggers:
   * - closing the goal root outline (group anchor): even when mode is self, the whole group closes,
   *   and the tutor tab should close;
   * - document-area 'close all': close only those goals with no document in another active group.
   * A stage outline is not a group anchor; closing it must not delete the whole tutor for the goal.
   */
  const beforeClose = beforeGroup
    ? closeTabs(beforeGroup.tabs, id, mode, beforeGroup.active, closingIds)
    : null
  const closingTabIds = new Set(
    (beforeGroup?.tabs ?? [])
      .filter((tab) => !beforeClose?.tabs.some((kept) => kept.id === tab.id))
      .map((tab) => tab.id),
  )
  const closedAnchorGoalIds = new Set<string>()
  for (const tab of beforeGroup?.tabs ?? []) {
    if (!closingTabIds.has(tab.id) || !isAnchorOutline(tab.ref, (nid) => goalOfNodeInStore(s, nid), (gid) => rootNodeOfGoal(s, gid))) continue
    const goalId = goalOfTabInStore(s, tab)
    if (goalId) closedAnchorGoalIds.add(goalId)
  }
  const allClosedGoalIds =
    mode === 'all'
      ? new Set(
          (beforeGroup?.tabs ?? [])
            .map((tab) => goalOfTabInStore(s, tab))
            .filter((goalId): goalId is string => !!goalId),
        )
      : new Set<string>()
  /*
   * The landing spot is picked only among tabs 'visible on the bar', same criterion as the tab
   * bar (see visibleTabs in groups/goals): tab entities all live in slots, and the bar draws only
   * 'common + current goal', so physically ordered there lie other goals' hidden tabs — landing by
   * physical order would land on a tab not on the bar.
   *
   * The ownership table must first be completed by the same `reconcileOwners`: the render layer
   * gets the completed table; if the landing read the original table from the archive, an
   * unregistered tab would count as 'visible' here but be hidden under another goal by `refOwner`
   * on the bar — 'close the current tab, but the body swaps to another group's already-closed copy'
   * is exactly what this discrepancy produces.
   */
  const owners = reconcileOwners(s.docArea.tabOwners, beforeTabs, (nid) => goalOfNodeInStore(s, nid), s.activeGoalId)
  /*
   * The landing spot must also exclude **structure pages (outline)**: it no longer draws on the tab
   * bar (see settle's note); landing on it equals landing on an 'invisible tab', and when settle
   * falls back to fix active it picks 'the group's first agentTeam' — which may be **another
   * goal's**, swapping the current session to someone else's on the spot (part of the user's
   * 2026-12-02 second report). Invisible things should not be a landing spot.
   */
  const docArea0 = closeIn(s.docArea, group, id, mode, closingIds, (tab) => isVisibleCloseTarget(s, owners, tab))
  /*
   * Group-anchor close (see unloadAnchoredGroups in groups/tabs): if what this batch closes is the
   * **goal root node's outline** (group anchor), the tabs still open under that goal close too,
   * cache not retained. If what closes is a **stage outline** (some child node's outline entry),
   * do nothing here — it is just an ordinary tab. 'Open a document elsewhere → close another outline
   * → that document gets popped away' was the accident scene of the old criterion (every outline
   * counted as anchor). A goal that is already gone (deleted with its tree) is not handled either:
   * that group of tabs should be buried with it.
   */
  const docArea1 = unloadAnchoredGroups(docArea0, beforeTabs, (nid) => goalOfNodeInStore(s, nid), (gid) => rootNodeOfGoal(s, gid))
  /*
   * The ownership table closes along with the tabs: once a tab closes, its entry in this slot (and
   * any slot) should not remain. Not actively closing would not error either (reconcileOwners sweeps
   * it on next read), but then state.json accumulates a string of ids pointing nowhere, found only
   * when switching to that goal — so clear it on this close instead.
   * (Tabs closed together with the group anchor are handled by unloadAnchoredGroups, not here.)
   */
  const live = new Set(allTabs(docArea0).map((t) => t.id))
  const goneIds = beforeTabs.filter((t) => !live.has(t.id)).map((t) => t.id)
  const docAreaCleaned = goneIds.length > 0 ? withOwners(docArea1, dropTabs(docArea1.tabOwners, goneIds)) : docArea1
  const docArea = docAreaCleaned
  const landing = focusedGroup(docArea)
  const nextRef = landing.tabs.find((t) => t.id === landing.active)?.ref ?? null
  const remainingGoals = new Set(
    allTabs(docArea)
      .map((tab) => goalOfTabInStore(s, tab))
      .filter((goalId): goalId is string => !!goalId),
  )
  const goalsClosed = [...closedAnchorGoalIds]
  for (const goalId of allClosedGoalIds) {
    if (!remainingGoals.has(goalId) && !goalsClosed.includes(goalId)) goalsClosed.push(goalId)
  }

  /*
   * Landing follow:
   * 1. If the current goal itself was closed (anchor unloaded or all its tabs left the active area):
   *    - if the landing sits on another surviving goal, switch node/session to that surviving goal;
   *    - if the landing belongs to no goal but another surviving goal exists, fall back to that
   *      surviving goal's root node;
   *    - if no surviving goal remains, actively clear activeGoalId and activeNodeId, so the Topbar /
   *      explorer do not keep the closed goal's highlight.
   * 2. Current goal not closed: keep the existing gate, follow only the current goal's own tabs,
   *    do not jump elsewhere.
   */
  const isCurrentGoalClosed = Boolean(
    s.activeGoalId && (!remainingGoals.has(s.activeGoalId) || goalsClosed.includes(s.activeGoalId)),
  )
  let base: LearnStore = s
  let nextDocArea = docArea
  if (isCurrentGoalClosed) {
    // When a tab group unloads from the tab bar, do not let other groups in the tab-group list step up; leave an empty tab bar (only the new tab).
    // Also clear activeGoalId and activeNodeId, so the explorer and Topbar keep no selected state.
    const g = groupOf(docArea, docArea.focus) ?? docArea.groups[0]
    if (g) {
      const existingBlank = g.tabs.find(isBlankTab)
      if (existingBlank) {
        nextDocArea = activateIn(docArea, g.id, existingBlank.id)
      } else {
        const blank = makeBlankTab()
        nextDocArea = activateIn(
          withDocs(docArea, {
            groups: docArea.groups.map((grp) => (grp.id === g.id ? { ...grp, tabs: [...grp.tabs, blank] } : grp)),
          }),
          g.id,
          blank.id,
        )
      }
    }
    base = { ...s, activeGoalId: null, activeNodeId: null }
  } else {
    const nextNodeId = nextRef && servesGoal(nextRef, (nid) => goalOfNodeInStore(s, nid), s.activeGoalId) ? tabNodeId(nextRef) : null
    /*
     * If the landing spot is **another goal's agent tab** (agentTeam / mind), the goal must follow
     * over.
     *
     * Sessions in agent pages are bucketed by the goal the tab binds to (AgentTeamPage → AgentSlot's
     * tabGoalId), while the explorer, top bar and tab bar read `store.activeGoalId`. Landing on
     * another goal's agent page without switching goal forks the two ends on the spot: the user sees
     * 'close the doc back to the agent page, chatting a's session, but the explorer highlights b':
     * one landing wrote two 'current goals'.
     *
     * Since the landing is the screen in front, it is the current goal; here activeGoalId syncs over.
     * Only agent-type tabs count: other goals' **node-type** tabs do not follow (existing rule,
     * see servesGoal in groups/goals) — following would swap the whole bar to another set, like
     * 'the whole group was closed'.
     */
    const landedGoal = goalToFollow(nextRef, s.activeGoalId)
    if (nextNodeId) base = deps.retargetNode(s, nextNodeId)
    else if (landedGoal && landedGoal !== s.activeGoalId) base = deps.retargetGoal(s, landedGoal)
    else base = s
  }

  const baseWithDocArea: LearnStore = { ...base, docArea: nextDocArea }
  return deps.onGoalsClosed && goalsClosed.length > 0
    ? deps.onGoalsClosed(baseWithDocArea, goalsClosed)
    : baseWithDocArea
}

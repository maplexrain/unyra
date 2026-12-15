import { useCallback, useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { DocView, LearnStore, LearnTab, TabRef, WebTabMeta } from '../../../learn/types'
import {
  PUBLIC_OWNER,
  activateIn,
  allTabs,
  claimTab,
  ensureGoalAgentTeamTab,
  findTab,
  focusedGroup,
  focusedTab,
  groupIdOfTab,
  goalToFollow,
  groupOf,
  isAnchorOutline,
  markActivityTab,
  openAnchorOutline,
  openGroupedDoc,
  openInGroup,
  openOutlineTab,
  outlineGroupForGoal,
  patchTab,
  refOwner,
  setFocus,
  syncGoalOutlineTabs,
  withOwners,
  type TabOwners,
} from '../../../learn/groups'
import { tabKey, tabNodeId, newWebKey, newBlankKey, makeTab } from '../../../learn/tabs'
import { nodeById, touchNode, ensureConversation, resolveDisplayedConversation } from '../../../learn/v4/view'
import { upsertAgentTab, withAgentTabs, removeAgentTabsOfGoals } from '../../../learn/agentTabs'
import { normalizeWebInput } from '../../../learn/webUrl'
import { isSafeAgentBrowserScope } from '../../../../shared/agentWebScope'
import { webviewOf } from '../../../learn/web/webviewRegistry'
import {
  agentWebGuestOf,
  isAgentWebTabOf,
  locateAgentWebGuest,
  noteAgentWebTab,
} from '../../../learn/web/agentWebTabs'
export { waitForAgentWebTabReady } from '../../../learn/web/agentWebTabs'
import { subscribeOpenGroupChat } from '../../../learn/groupChatAttention'
import { buildJumpToElementScript } from '../../../learn/web/guestJump'
import { isElectron, isWeb, native } from '../../../lib/native'
import { openExternalLink } from '../../../lib/externalLink'
import { requestReveal } from '../explorer/reveal'
import { emptyNote, noteEntityOf } from './panes'
import { getNodesByKind } from '../../../learn/v4/selectors'
import { goalConvByGoal, goalFocusByGoal } from './goalFocus'
import { fileNodeForLocalPath, localPathOfFileNode } from '../../../learn/fileNodeCopy'
import { setVimPageOpener } from '../../../lib/vimPage'
import { getAgentPane, openAgentPane, setAgentPaneTab } from './agentPane'
import { attachGuestKeyBridge } from './guestKeyBridge'
import { paneOpenTarget } from './paneOpenGuard'
import { openSettingsTab } from './agentSlotTabs'

/** Host capabilities needed for opening and navigation (late-bound handles are declared by the host first and filled in here, see each note) */
export interface TabOpeningDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  setSidebarOpen: Dispatch<SetStateAction<boolean>>
  setOutlineFocus: Dispatch<SetStateAction<{ nodeId: string; nonce: number } | null>>
  /** Openers that useAgent / examTools must get before this hook (see the host's declaration site) */
  openTabRef: RefObject<(ref: TabRef, preferredView?: DocView, opts?: { activity?: boolean }) => void>
  openSettingsRef: RefObject<() => void>
  /** The structure page has been removed: when the user clicks 'outline / structure' again, show the node-universe floating panel instead */
  onOpenTopology?: (goalId: string, nodeId?: string) => void
}

/**
 * Which goal a tab currently belongs to (reverse-looked-up by tab **id**).
 *
 * Same criterion as groups/goals's refOwner, except that side receives a
 * TabRef and this side receives an id. When not found in the ownership table,
 * fall back to computing (the tab itself carries nodeId), so 'is this tab
 * mine' always has an answer — when unsure, count it as 'not', and switching
 * goals still collapses it.
 */
function ownerOfTabId(s: LearnStore, tabId: string, owners: TabOwners): string {
  for (const [owner, ids] of Object.entries(owners)) if (ids.includes(tabId)) return owner
  const tab = findTab(s.docArea, tabId)
  return tab ? refOwner(tab.ref, (nodeId) => nodeById(s, nodeId)?.goalId ?? null) : PUBLIC_OWNER
}

/**
 * Whether the focus slot is currently on the agent page; returns that one chat
 * tab.
 *
 * When browser.* opens a tab this is the only thing checked: on the chat page →
 * switch the tab bar to the side-pane form and put this tab in it; not on the
 * chat page → land quietly in the tab bar, do not change activation, do not
 * interrupt reading.
 */
function agentPageTabOf(s: LearnStore): LearnTab | null {
  const g = focusedGroup(s.docArea)
  const tab = g?.tabs.find((t) => t.id === g.active) ?? null
  return tab?.ref.kind === 'agentTeam' ? tab : null
}

/**
 * Opening and navigation: every write entry for 'what the document area is
 * looking at now'.
 *
 * - openTab is the single entry (three tab kinds, one path); retargetNode /
 *   retargetGoal / goalTabGroup are the single convergence point of the seven
 *   navigation paths (document area, agent tab, sidebar, link, chip all go
 *   here);
 * - built-in browser web tabs (webMeta live info, opening tab, address
 *   write-back) also live in this domain;
 * - whole-group switching of the goal tab group (top-bar menu / sidebar) and
 *   its cache cleanup.
 */
export function useTabOpening({
  getLatest,
  set,
  setSidebarOpen,
  setOutlineFocus,
  openTabRef,
  openSettingsRef,
  onOpenTopology,
}: TabOpeningDeps) {
  /**
   * Goal tab group: when **switching to a goal**, move the document area to that
   * goal's set of tabs.
   *
   * Original requirement: 'the explorer's goal node text used to click-open the
   * teaching document; refactored to click-create a tab group, and opening any
   * level of document file under the current goal is recorded by the tab group' —
   * landed as this rule:
   *
   * - The goal's own tabs **stay open in the document area** (not closed on
   *   switching away); switching goals only changes the **visible** set;
   * - so switching back, 'the documents viewed in this goal last time' are still
   *   there as they were;
   * - on first switch to a goal, open its **outline page** as a tab and fill in
   *   the agent team fixed tabs; when opening the group (`preferAgent`), the agent
   *   tab is activated by default, and the structure tab always sorts after it.
   *
   * The landing slot is the **focus slot** (same rule as openTab): switching
   * goals does not touch the split layout, only swaps documents in the current
   * slot — the user's arranged left/right halves must not be scattered by one
   * goal switch.
   *
   * With `toOutline` (clicking the goal's title in the sidebar) **focus lands on
   * the outline**; `preferAgent` takes priority; when both are given the agent
   * wins, and only falls back to outline if the team tab is not found. When the
   * outline page is open in another slot, switch to that slot too (do not open a
   * second one, same rule as openTab).
   */
  const goalTabGroup = useCallback(
    (s: LearnStore, goalId: string, opts: { toOutline?: boolean; preferAgent?: boolean } = {}): LearnStore => {
      const goal = s.goals.find((x) => x.id === goalId)
      if (!goal) return s
      const anchorNodeId = goal.rootNodeId || goal.id
      const rootRef: TabRef & { kind: 'outline' } = { kind: 'outline', nodeId: anchorNodeId, goalId: goal.id }
      const rootId = tabKey(rootRef)
      const teamRef = { kind: 'agentTeam', goalId: goal.id } as TabRef & { kind: 'agentTeam'; goalId: string }
      const teamId = tabKey(teamRef)
      const owners = s.docArea.tabOwners ?? {}
      let docArea = syncGoalOutlineTabs(s.docArea, s.goals)
      const home = groupIdOfTab(docArea, rootId)
      const goalOf = (id: string) => nodeById(s, id)?.goalId ?? (s.goals.some((g) => g.id === id) ? id : null)
      docArea = home
        ? docArea
        : openAnchorOutline(docArea, docArea.focus, rootRef, goalOf, Date.now())
      const anchorGroup = groupIdOfTab(docArea, rootId) ?? docArea.focus
      /*
       * On opening the group, run ensure once regardless of whether the team tab
       * already exists: it reorders the system fixed tabs to 'agent before structure'.
       * When an old archive has the reversed order, this step corrects it rather
       * than only sorting on creation.
       */
      if (!home || opts.preferAgent) {
        docArea = ensureGoalAgentTeamTab(docArea, goalId, Date.now(), {
          targetGroupId: anchorGroup,
          ...(opts.preferAgent ? { activate: true } : {}),
        })
      }
      /*
       * On goal switch the landing **must land on this goal's own agent page**.
       *
       * Previously this was 'the first tab under this goal', but a goal's outline can
       * sort before its own agent page (`orderSystemPinnedTabs` only pulls the
       * **first** agentTeam forward; when another goal's team tab sits in between,
       * this goal's order gets scrambled) — so 'switch to b' landed on an outline,
       * and `settle` fixing active again picked 'the first agentTeam in the group',
       * often a's: the screen instantly became a's conversation while activeGoalId
       * was still b (the scene of the user's second report on 2026-12-02).
       *
       * So here we first fill in the team tab (open one if missing, do not grab
       * activation), then recognize only `teamId`.
       */
      if (!docArea.groups.some((g) => g.tabs.some((t) => t.id === teamId))) {
        docArea = ensureGoalAgentTeamTab(docArea, goalId, Date.now(), { targetGroupId: anchorGroup })
      }
      if (opts.preferAgent) {
        /*
         * When opening a goal tab group, land on the 'agent' tab by default: this is
         * the entry and the collaboration surface the user wants to see. The team tab
         * may already be in another split slot (the fixed region does not guarantee it
         * is only in the focus slot); prefer activating in its slot, and only fall back
         * to outline when not found — do not open a second team tab just to activate.
         */
        const teamGroup = groupIdOfTab(docArea, teamId)
        if (teamGroup) docArea = activateIn(docArea, teamGroup, teamId)
        else if (opts.toOutline) {
          const at = groupIdOfTab(docArea, rootId)
          if (at) docArea = activateIn(docArea, at, rootId)
        }
      } else if (opts.toOutline) {
        const at = groupIdOfTab(docArea, rootId)
        if (at) docArea = activateIn(docArea, at, rootId)
      } else {
        for (const g of docArea.groups) {
          const activeTab = g.active ? g.tabs.find((t) => t.id === g.active) : undefined
          const activeOwner = activeTab ? ownerOfTabId(s, activeTab.id, owners) : goalId
          if (g.active !== rootId && activeOwner !== goalId) {
            // If this goal has its own agent page in this slot, use it (the team tab is globally unique, see tabs's tabKey);
            // without that one, stay in place; do not push another goal's team tab onto the screen
            const team = g.tabs.find((t) => t.id === teamId)
            if (team) docArea = activateIn(docArea, g.id, team.id)
          }
        }
      }
      return { ...s, docArea: withOwners(docArea, claimTab(docArea.tabOwners, goalId, rootId)) }
    },
    [],
  )

  const retargetGoal = useCallback(
    (s: LearnStore, goalId: string): LearnStore => {
      const goal = s.goals.find((g) => g.id === goalId)
      if (!goal) return s
      const rememberedConv = goalConvByGoal.get(goalId)
      const validRemembered =
        rememberedConv && s.conversations.some((c) => c.id === rememberedConv && c.goalId === goalId)
          ? rememberedConv
          : null
      const convId =
        s.activeConversationId &&
        s.conversations.some((c) => c.id === s.activeConversationId && c.goalId === goalId)
          ? s.activeConversationId
          : (validRemembered ?? resolveDisplayedConversation(s, goalId) ?? null)
      if (convId) goalConvByGoal.set(goalId, convId)
      const tabbed0 = upsertAgentTab(
        s.agentTabs ?? [],
        s.agentActiveTab ?? null,
        { kind: 'goal', goalId, conversationId: convId },
        true,
      )
      const tabbed = withAgentTabs(s, tabbed0.tabs, tabbed0.active)
      const conv = tabbed.activeConversationId
        ? tabbed.conversations.find((c) => c.id === tabbed.activeConversationId)
        : undefined
      const goalChanged = s.activeGoalId !== goalId
      const withGoalTabs = (next: LearnStore): LearnStore =>
        goalChanged ? goalTabGroup(next, goalId) : next
      if (conv && conv.goalId === goalId) {
        if (tabbed.activeGoalId === goalId && tabbed.activeNodeId === null) return withGoalTabs(tabbed)
        return withGoalTabs({ ...tabbed, activeGoalId: goalId, activeNodeId: null })
      }
      const ensured = ensureConversation(tabbed, goalId)
      goalConvByGoal.set(goalId, ensured.conversationId)
      const retabbed0 = upsertAgentTab(
        ensured.store.agentTabs ?? [],
        ensured.store.agentActiveTab ?? null,
        { kind: 'goal', goalId, conversationId: ensured.conversationId },
        true,
      )
      const retabbed = withAgentTabs(ensured.store, retabbed0.tabs, retabbed0.active)
      return withGoalTabs({
        ...retabbed,
        activeGoalId: goalId,
        activeNodeId: null,
        activeConversationId: ensured.conversationId,
      })
    },
    [goalTabGroup],
  )

  const retargetNode = useCallback(
    (s: LearnStore, nodeId: string): LearnStore => {
      const node = nodeById(s, nodeId)
      if (!node) return s
      // 'Which node of this goal was viewed most recently': both the sent target (agentView.nodeId) and the busy marker read it.
      // Written in retargetNode rather than each caller — closeTab's landing goes through here too; missing it would be off by a slot.
      goalFocusByGoal.set(node.goalId, node.id)
      // Goal-level mentor tab: open it, bring to front, and align the tab's conversation to the current landing
      const rememberedConv = goalConvByGoal.get(node.goalId)
      const validRemembered =
        rememberedConv && s.conversations.some((c) => c.id === rememberedConv && c.goalId === node.goalId)
          ? rememberedConv
          : null
      const convId = s.activeConversationId &&
        s.conversations.some((c) => c.id === s.activeConversationId && c.goalId === node.goalId)
        ? s.activeConversationId
        : (validRemembered ?? resolveDisplayedConversation(s, node.goalId) ?? null)
      if (convId) goalConvByGoal.set(node.goalId, convId)
      const tabbed0 = upsertAgentTab(s.agentTabs ?? [], s.agentActiveTab ?? null, { kind: 'goal', goalId: node.goalId, conversationId: convId }, true)
      const tabbed = withAgentTabs(s, tabbed0.tabs, tabbed0.active)
      const conv = tabbed.activeConversationId
        ? tabbed.conversations.find((c) => c.id === tabbed.activeConversationId)
        : undefined
      /*
       * Goal tab group: **only when the goal really changed** does the document area
       * move.
       *
       * When switching nodes within the same goal (clicking a teaching document, a
       * note, or another node in the outline), the tab bar already rests on that
       * set; switching again would displace the document the user just opened — so
       * the criterion compares against the previous moment's activeGoalId, not
       * 'which goal this landing belongs to'.
       */
      const goalChanged = s.activeGoalId !== node.goalId
      const withGoalTabs = (next: LearnStore): LearnStore =>
        goalChanged ? goalTabGroup(next, node.goalId) : next
      if (conv && conv.goalId === node.goalId) {
        if (node.id === tabbed.activeNodeId && tabbed.activeGoalId === node.goalId) return withGoalTabs(tabbed)
        return withGoalTabs({ ...tabbed, activeGoalId: node.goalId, activeNodeId: node.id })
      }
      /*
       * ensureConversation is called once only: when the goal has no conversation it
       * **creates** one; calling twice builds two different ones (each with a uuid),
       * while the store keeps only the first and activeConversationId points to the
       * second — the conversation panel then points at a nonexistent conversation,
       * blank. The conversation recorded in the tab is aligned to this newly created
       * one as well (it has no conversation yet on upsert).
       */
      const ensured = ensureConversation(tabbed, node.goalId)
      const retabbed0 = upsertAgentTab(
        ensured.store.agentTabs ?? [],
        ensured.store.agentActiveTab ?? null,
        { kind: 'goal', goalId: node.goalId, conversationId: ensured.conversationId },
        true,
      )
      const retabbed = withAgentTabs(ensured.store, retabbed0.tabs, retabbed0.active)
      return withGoalTabs({
        ...retabbed,
        activeGoalId: node.goalId,
        activeNodeId: node.id,
        activeConversationId: ensured.conversationId,
      })
    },
    [goalTabGroup],
  )

  /**
   * Open (or activate) a tab: the single entry for what the document area is
   * looking at now.
   *
   * Three tab kinds go through one path: a node's teaching document, one of the
   * node's notes, a local file on disk. The tab itself only records 'what it
   * points to' (see learn/types's TabRef); whether the thing to open still
   * exists is judged here — pointing at a deleted node returns quietly instead
   * of opening a blank tab.
   *
   * Node-kind tabs also move the 'current node' along (see retargetNode);
   * touchNode also records 'recently studied / study count' here — opening a
   * knowledge point is the single entry for both. Local file tabs do not touch
   * the node: it belongs to no goal, and the conversation panel keeps talking
   * about the previous node.
   *
   * Lands in the **focus slot** (see groups's openInGroup): that slot is where
   * the user last clicked; 'open a new document' should land in the slot they
   * are currently looking at; if already open in another slot, switch there
   * instead of opening a second copy.
   */
  const openTab = useCallback(
    (targetRef: TabRef, preferredView?: DocView, opts?: { activity?: boolean }) => {
      if (isWeb() && targetRef.kind === 'web') {
        if (targetRef.url) {
          void openExternalLink(targetRef.url)
        }
        return
      }
      const s = getLatest()
      let ref = targetRef
      /*
       * Local file tabs first recognize 'is this a file card': explorer, related
       * navigation, and chips often carry only the path. Once recognized,
       * fileNodeId / goalId are filled in so the tab can read the annotations and
       * OCR cache on the node, rather than re-recognize from scratch as an ordinary
       * external-file tab (what the user sees is 'cache gone').
       */
      if (ref.kind === 'local' && !ref.fileNodeId) {
        const fileNode = fileNodeForLocalPath(s, ref.path)
        if (fileNode) {
          const abs = localPathOfFileNode(s, fileNode)
          ref = {
            ...ref,
            ...(abs ? { path: abs } : {}),
            title: ref.title || fileNode.title,
            fileNodeId: fileNode.id,
            goalId: fileNode.goalId,
          }
        }
      }
      /*
       * The structure page has been deleted: all old 'open outline / structure'
       * entries now pop up the node-universe floating panel. The group anchor
       * outline is still maintained in the background by the grouping pure function,
       * but the user no longer sees it.
       */
      if (ref.kind === 'outline' && onOpenTopology) {
        const outlineRef = ref
        const owningGoal = s.goals.find(
          (g) =>
            g.id === outlineRef.goalId ||
            g.id === outlineRef.nodeId ||
            g.rootNodeId === outlineRef.nodeId,
        )
        const gid =
          owningGoal?.id ?? outlineRef.goalId ?? nodeById(s, outlineRef.nodeId)?.goalId ?? s.activeGoalId
        if (gid) {
          onOpenTopology(gid, outlineRef.nodeId)
          return
        }
      }
      if (ref.kind === 'agentTeam' && !ref.goalId && s.activeGoalId) {
        ref = { kind: 'agentTeam', goalId: s.activeGoalId }
      }
      // Orphan-note tab: nodeId holds the note's own id, not matching any node but matching the orphan pool = a legal tab
      // (same usage as a bound note; the only difference is that relationship line — see workspace/panes's noteEntityOf)
      const freeNote = ref.kind === 'note' ? noteEntityOf(s, ref) : null
      const initialNodeId = tabNodeId(ref)
      const initialNode = initialNodeId ? nodeById(s, initialNodeId) : undefined
      const isGoalOutline =
        ref.kind === 'outline' &&
        s.goals.some(
          (g) =>
            g.id === initialNodeId ||
            g.id === (ref as { goalId?: string }).goalId ||
            g.rootNodeId === initialNodeId,
        )
      if (initialNodeId && !initialNode && !freeNote && !isGoalOutline) return
      let targetGoalId: string | null = null
      if (ref.kind === 'outline') {
        const goal =
          (initialNode ? s.goals.find((g) => g.id === initialNode.goalId) : null) ??
          s.goals.find(
            (g) =>
              g.id === initialNodeId ||
              g.id === (ref as { goalId?: string }).goalId ||
              g.rootNodeId === initialNodeId,
          )
        if (goal) {
          targetGoalId = goal.id
          const anchorNodeId = goal.rootNodeId || goal.id
          if (initialNode && ref.nodeId !== anchorNodeId) {
            setOutlineFocus({ nodeId: ref.nodeId, nonce: Date.now() })
          }
          ref = { kind: 'outline', nodeId: anchorNodeId, goalId: goal.id }
        }
      }
      /*
       * Side-pane form **guard** (user 2026-12-02: adding a tab in side-pane form
       * reverts the form to top bar): the criterion and reasoning are all in
       * paneOpenGuard; here only the two follow-up side effects after opening —
       * restore the global activation (including the goal / node / conversation
       * retargeted away on open) to this slot's chat page, then hand the new tab
       * over to the side pane's own activation. The settings page still goes
       * straight through.
       */
      const intoPane = paneOpenTarget(s.docArea, ref, getAgentPane().open)
      const nodeId = tabNodeId(ref)
      /*
       * A local file tab itself has no nodeId (tabKey uses fileNodeId / path), but a
       * tab opened from a file node must switch both the active node and goal to
       * where the file belongs; otherwise when opening an HTML/text across goals,
       * the tab lands in the old goal's group and the explorer still highlights the
       * old node — it looks like 'jumped to another goal'.
       */
      const boundFileNode =
        ref.kind === 'local' && ref.fileNodeId ? nodeById(s, ref.fileNodeId) : undefined
      if (ref.kind === 'local' && ref.fileNodeId && !boundFileNode) return
      const node = nodeId ? nodeById(s, nodeId) : boundFileNode
      if (nodeId && !node && !freeNote && !isGoalOutline) return
      const wasActive = focusedTab(s.docArea)?.id === tabKey(ref)
      const base = node
        ? touchNode(retargetNode(s, node.id), node.id)
        : isGoalOutline && targetGoalId
          ? retargetGoal(s, targetGoalId)
          : ref.kind === 'agentTeam' && ref.goalId && s.goals.some((g) => g.id === ref.goalId)
            ? retargetGoal(s, ref.goalId)
            : s
      /*
       * Bound video tab: opening it = opening the tab group of the goal it belongs
       * to as well (goalTabGroup opens the group anchor), the video tab lands in the
       * focus slot and is registered under that goal, and the goal switches along —
       * 'opening a study video also opens the tab group corresponding to the study
       * goal'. When the group anchor closes (whole group closed), it disappears
       * with the group and reopens on demand next time. Unbound ones, or ones whose
       * bound goal no longer exists, go through the ordinary open path below
       * (public tab).
       */
      if (ref.kind === 'web' && ref.fileNodeId && ref.goalId) {
        const boundGoal = base.goals.find((g) => g.id === ref.goalId)
        if (boundGoal) {
          const remembered = goalFocusByGoal.get(boundGoal.id)
          const focusId =
            (remembered && nodeById(base, remembered) ? remembered : null) ??
            Object.values(base.nodes).find((n) => n.goalId === boundGoal.id)?.id ??
            null
          const retargeted = focusId ? retargetNode(base, focusId) : retargetGoal(base, boundGoal.id)
          const grouped = goalTabGroup(retargeted, boundGoal.id)
          const openedW = openInGroup(
            grouped.docArea,
            grouped.docArea.focus,
            ref,
            Date.now(),
            undefined,
            (id) => nodeById(base, id)?.goalId ?? null,
          )
          set({
            ...grouped,
            docArea: withOwners(openedW, claimTab(openedW.tabOwners, boundGoal.id, tabKey(ref))),
          })
          if (wasActive) requestReveal()
          setSidebarOpen(false)
          return
        }
      }
      if (ref.kind === 'video') {
        const videos = getNodesByKind(base, 'video')
        const matchingVNode = ref.nodeId
          ? videos.find((v) => v.id === ref.nodeId)
          : videos.find((v) => ref.videoId && v.data.videoId === ref.videoId)
        const vNodeId = ref.nodeId || matchingVNode?.id
        const vId = ref.videoId || matchingVNode?.data.videoId || undefined
        const gid = ref.goalId ?? matchingVNode?.goalId ?? null
        const boundGoal = gid ? base.goals.find((g) => g.id === gid) : undefined
        if (boundGoal) {
          const vRef: TabRef = {
            kind: 'video',
            ...(vNodeId ? { nodeId: vNodeId } : {}),
            ...(vId ? { videoId: vId } : {}),
            goalId: boundGoal.id,
          }
          /*
           * 'Actually opening the tab group' = the same semantics as opening a document
           * of this goal (retargetNode): the current node/goal lands on this goal (the
           * top bar's goal name reads from activeNode's goal — writing only
           * activeGoalId without activeNodeId leaves the goal name empty), and the
           * goal-level mentor tab is opened and brought to front. The landing node uses
           * 'the goal's most recently viewed node', otherwise the root. Afterward the
           * group anchor switch is patched once more: if the goal was already active,
           * retargetNode does not switch groups; if the anchor is closed (group closed),
           * here only the outline is reopened. A video is not a knowledge node;
           * touchNode is not touched.
           */
          const remembered = goalFocusByGoal.get(boundGoal.id)
          const focusId =
            (remembered && nodeById(base, remembered) ? remembered : null) ??
            Object.values(base.nodes).find((n) => n.goalId === boundGoal.id)?.id ??
            null
          const retargeted = focusId ? retargetNode(base, focusId) : retargetGoal(base, boundGoal.id)
          const grouped = goalTabGroup(retargeted, boundGoal.id)
          const openedV = openInGroup(
            grouped.docArea,
            grouped.docArea.focus,
            vRef,
            Date.now(),
            undefined,
            (id) => nodeById(base, id)?.goalId ?? null,
          )
          set({
            ...grouped,
            docArea: withOwners(openedV, claimTab(openedV.tabOwners, boundGoal.id, tabKey(vRef))),
          })
          if (wasActive) requestReveal()
          setSidebarOpen(false)
          return
        }
      }
      /*
       * An empty note is fixed to the 'source (edit) view' on the spot: this
       * default is computed from the body, but the moment the user types the first
       * character it flips back to preview (see emptyNote and learn/tabs's
       * viewOf).
       */
      const startView: DocView | undefined =
        preferredView ?? (ref.kind === 'note' && emptyNote(s, makeTab(ref, 0)) ? 'source' : undefined)
      const goalOf = (id: string) => nodeById(base, id)?.goalId ?? (base.goals.some((g) => g.id === id) ? id : null)
      /** 'Goal → root node': the second hop of the group-anchor criterion (see groups/tabs's isAnchorOutline) */
      const rootOf = (goalId: string) => {
        const g = base.goals.find((x) => x.id === goalId)
        return g ? g.rootNodeId || g.id : null
      }
      /*
       * Three tab kinds, three paths (criteria and rules are all in groups/tabs;
       * here only dispatch):
       * - Group anchor (outline of the goal root node): brings the docked whole
       *   group back into line (openAnchorOutline);
       * - Stage outline (outline entry of some child node): just an ordinary tab,
       *   opening / closing does not touch any group;
       * - Group-associated document (teaching document, workspace internal file): go
       *   through its 'group' first before entering (openGroupedDoc; original
       *   requirement in that docstring). The path entered from the outline
       *   (OutlineView's onOpenNode) is identity — the outline is in the focus
       *   slot, land back in place.
       */
      const opened =
        ref.kind === 'outline'
          ? isAnchorOutline(ref, goalOf, rootOf)
            ? openAnchorOutline(base.docArea, base.docArea.focus, ref, goalOf, Date.now())
            : openOutlineTab(base.docArea, base.docArea.focus, ref, goalOf, Date.now())
          : nodeId && node
            ? openGroupedDoc(base.docArea, ref as TabRef & { nodeId: string }, rootOf(node.goalId), goalOf, Date.now(), startView)
            : openInGroup(base.docArea, base.docArea.focus, ref, Date.now(), startView, goalOf)
      /*
       * Register ownership (see groups/goals): any tab opened while the current tab
       * group is active counts as part of the current tab group; if the tab itself
       * is hard-bound to another goal (e.g. clicking another goal's node in the
       * sidebar), it belongs to that goal itself.
       */
      const specificGoal = (ref as { goalId?: string }).goalId || (node ? node.goalId : null) || freeNote?.goalId || null
      const derivedOwner = refOwner(ref, goalOf)
      /*
       * Settings page, plugin page, **single-agent settings page**, and knowledge
       * base belong to the public: they are configuration / app pages that follow
       * the person, not any goal — if hung under the current goal, one goal switch
       * makes it disappear from the bar and the user thinks it was closed.
       */
      const owner =
        ref.kind === 'settings' ||
        ref.kind === 'pluginPage' ||
        ref.kind === 'agentProfile' ||
        ref.kind === 'knowledge'
          ? PUBLIC_OWNER
          : specificGoal ||
            (derivedOwner && derivedOwner !== PUBLIC_OWNER ? derivedOwner : null) ||
            base.activeGoalId ||
            PUBLIC_OWNER
      let finalDocs = withOwners(opened, claimTab(opened.tabOwners, owner, tabKey(ref)))
      if (owner !== PUBLIC_OWNER && base.goals.some((g) => g.id === owner)) {
        const hadTeamAlready =
          allTabs(base.docArea).some((t) => t.id === `team:${owner}`)
        if (!hadTeamAlready && allTabs(finalDocs).every((t) => t.id !== `team:${owner}`)) {
          const teamGroup = groupIdOfTab(finalDocs, tabKey(ref)) ?? finalDocs.focus
          finalDocs = ensureGoalAgentTeamTab(finalDocs, owner, Date.now(), { targetGroupId: teamGroup })
        }
      }
      if (opts?.activity) finalDocs = markActivityTab(finalDocs, tabKey(ref))
      set({ ...base, docArea: finalDocs })
      /*
       * Guard: restore global activation back to the chat page, hand the new tab to
       * the side pane (criterion and reasoning in paneOpenGuard). Only do this when
       * the new tab really lands in that slot — opening in another slot (focus
       * already gone) means 'opened as a tab over there', the side pane does not
       * grab.
       */
      if (intoPane) {
        const after = getLatest()
        const openedId = tabKey(ref)
        const home = after.docArea.focus === intoPane.groupId ? groupOf(after.docArea, intoPane.groupId) : null
        if (home && home.tabs.some((t) => t.id === openedId)) {
          set({
            ...after,
            /* If opening moved the context along (another goal's document retargetNode), restore the goal too */
            activeGoalId: base.activeGoalId,
            activeNodeId: base.activeNodeId,
            activeConversationId: base.activeConversationId,
            agentActiveTab: base.agentActiveTab,
            docArea: activateIn(after.docArea, intoPane.groupId, intoPane.chatTabId),
          })
          openAgentPane(openedId)
        }
      }
      if (wasActive) requestReveal()
      setSidebarOpen(false)
    },
    [getLatest, retargetNode, retargetGoal, goalTabGroup, set],
  )
  // Fill the back-reference in an effect (no ref writing during render): openTab's identity changes with dependencies; swap to the latest copy after each render
  useEffect(() => {
    openTabRef.current = openTab
    // The ordinary 'settings' entry always lands on regular first; the global agent entry explicitly switches to agent before openTab.
    openSettingsRef.current = () => openSettingsTab(openTab)
    setVimPageOpener(() => openTab({ kind: 'vim' }))
    return () => setVimPageOpener(null)
  }, [openTab])

  // On startup or first mount: if the open learning goal's 'structure' tab is missing the same-group 'agent team' fixed tab, fill it in automatically;
  // the current goal group activates its own agent tab by default (user's rule: opening a tab group shows the agent by default).
  const didEnsureGoalTeamsRef = useRef(false)
  useEffect(() => {
    if (didEnsureGoalTeamsRef.current) return
    didEnsureGoalTeamsRef.current = true
    const cur = getLatest()
    let nextDocs = cur.docArea
    let updated = false
    for (const goal of cur.goals) {
      const outlineGrp = outlineGroupForGoal(nextDocs, goal)
      if (!outlineGrp) continue
      const teamId = `team:${goal.id}`
      const hasTeam = allTabs(nextDocs).some((t) => t.id === teamId)
      if (!hasTeam) {
        nextDocs = ensureGoalAgentTeamTab(nextDocs, goal.id, Date.now(), {
          targetGroupId: outlineGrp,
          ...(cur.activeGoalId === goal.id ? { activate: true } : {}),
        })
        updated = true
      } else if (cur.activeGoalId === goal.id) {
        // Old archives may still be 'structure → agent'; ensure's reorderTabs corrects it to agent first
        nextDocs = ensureGoalAgentTeamTab(nextDocs, goal.id, Date.now(), {
          targetGroupId: outlineGrp,
          activate: true,
        })
        updated = true
      }
    }
    if (updated) {
      set({ ...cur, docArea: nextDocs })
    }
  }, [getLatest, set])

  // Listen for global open-tab requests (e.g. OCR plugin guidance)
  useEffect(() => {
    const onOpenGlobalTab = (e: CustomEvent<TabRef>) => {
      if (!e.detail) return
      // Programmatically opening settings (PDF OCR guidance etc.) always lands on regular paging first; the global agent has a dedicated entry.
      if (e.detail.kind === 'settings') openSettingsTab(openTab)
      else openTab(e.detail)
    }
    window.addEventListener('moji:open-tab', onOpenGlobalTab as EventListener)
    return () => window.removeEventListener('moji:open-tab', onOpenGlobalTab as EventListener)
  }, [openTab])

  // Group message push click: open the corresponding goal's agent team tab first; after the goal tab mounts, AgentSlot selects the group chat
  useEffect(
    () =>
      subscribeOpenGroupChat((req) => {
        openTab({ kind: 'agentTeam', goalId: req.goalId })
      }),
    [openTab],
  )

  /**
   * Click a **goal node** in the explorer: switch to its goal tab group,
   * landing by default on the 'agent' tab.
   *
   * Original requirement: 'the explorer's goal node text used to click-open the
   * teaching document; refactored to click-create a tab group'; now add one more:
   * 'each time the tab group opens, activate the agent tab by default'. So here
   * we no longer force landing on the outline; after the goal group opens it
   * shows the agent entry; the structure tab stays in the left fixed region and
   * can be clicked back anytime.
   *
   * Two concrete things:
   * 1. Move the 'current goal' to it (one retargetNode path; the conversation
   *    panel / agent tab align along);
   * 2. Switch the document area to its set of tabs and activate that group's
   *    agent tab (see goalTabGroup's preferAgent) — the goal's own tabs are
   *    still there under this goal, visible as-is when switching back.
   */
  const openGoalGroup = useCallback(
    (targetId: string) => {
      const s = getLatest()
      const goal =
        s.goals.find((g) => g.id === targetId) ??
        (nodeById(s, targetId)?.goalId ? s.goals.find((g) => g.id === nodeById(s, targetId)!.goalId) : null)
      if (!goal) return
      const goalId = goal.id
      const node = nodeById(s, targetId) ?? (goal.rootNodeId ? nodeById(s, goal.rootNodeId) : null)
      const base = node ? touchNode(retargetNode(s, node.id), node.id) : retargetGoal(s, goalId)
      const next = goalTabGroup(base, goalId, { preferAgent: true })
      set(next)
      if (focusedTab(s.docArea)?.id === focusedTab(next.docArea)?.id) requestReveal()
      setSidebarOpen(false)
    },
    [getLatest, retargetNode, retargetGoal, goalTabGroup, set],
  )

  /**
   * Activate a tab already open (click the tab bar).
   *
   * Node-kind tabs also move the 'current node' along — clicking another node's
   * tab, what you look at and talk about should be that node. Previously this
   * only moved activeNodeId: on cross-goal tab switch the conversation panel
   * stayed on the previous goal's conversation, the document changed but the
   * Agent was still talking about someone else's business.
   */
  const activateTab = useCallback(
    (id: string) => {
      const s = getLatest()
      const tab = findTab(s.docArea, id)
      const group = groupIdOfTab(s.docArea, id)
      if (!tab || !group) return
      const fromTab = focusedTab(s.docArea)
      const nodeId = tabNodeId(tab.ref)
      /*
       * The clicked one is **another goal's agent tab** (agentTeam / mind): the
       * goal must switch along.
       *
       * Conversations in the agent page are bucketed by the goal bound to the tab
       * (AgentTeamPage → AgentSlot's tabGoalId), while the explorer, top bar, and
       * tab bar read store.activeGoalId — only activating the tab without
       * switching the goal forks both ends on the spot: the page talks about a,
       * yet the explorer still lights up b.
       */
      const pageGoal = goalToFollow(tab.ref, s.activeGoalId)
      const base = nodeId
        ? retargetNode(s, nodeId)
        : pageGoal && pageGoal !== s.activeGoalId
          ? retargetGoal(s, pageGoal)
          : s
      const wasActive = fromTab?.id === id && s.docArea.focus === group
      // activateIn also moves focus to that slot along the way: clicking a tab elsewhere, the next actions (open document, Ctrl+W) should all land in that slot
      set({ ...base, docArea: activateIn(base.docArea, group, id) })
      // When the same tab has no activeTab change, wake the sidebar separately to complete repeat location.
      if (wasActive) requestReveal()
    },
    [getLatest, retargetNode, retargetGoal, set],
  )

  /**
   * Web tab **live info** (in-session, not persisted): title, icon, loading
   * state. Driven by page events; the tab bar and address-bar toolbar read it;
   * after restart it is relearned from page events, and learn/state does not
   * track this field.
   */
  const [webMeta, setWebMeta] = useState<Record<string, WebTabMeta>>({})
  const patchWebMeta = useCallback((id: string, p: Partial<WebTabMeta>) => {
    setWebMeta((prev) => {
      const base: WebTabMeta = prev[id] ?? { url: '', loading: false, canBack: false, canFwd: false, error: null }
      return { ...prev, [id]: { ...base, ...p } }
    })
  }, [])

  /** Selector to jump to (url#selector syntax supported) */
  const pendingJumpsRef = useRef<Map<string, string>>(new Map())

  /**
   * Open a web tab: url normalized (learn/webUrl); empty string = start page
   * (address bar only). Web popups / target=_blank (intercepted by the main
   * process and pushed back, see electron/app/webSession) also land here.
   */
  const openWebTab = useCallback(
    (url: string, selector?: string): string => {
      const targetUrl = normalizeWebInput(url)
      if (isWeb()) {
        if (targetUrl) {
          void openExternalLink(targetUrl)
        }
        return ''
      }
      const s = getLatest()

      // Check whether a web tab for it already exists (singleton activation)
      if (targetUrl) {
        let existingTabId: string | null = null
        let existingGroupId: string | null = null
        for (const g of s.docArea.groups) {
          for (const t of g.tabs) {
            if (t.ref.kind === 'web' && normalizeWebInput(t.ref.url) === targetUrl) {
              existingTabId = t.id
              existingGroupId = g.id
              break
            }
          }
          if (existingTabId) break
        }

        if (existingTabId && existingGroupId) {
          set({
            ...s,
            docArea: activateIn(setFocus(s.docArea, existingGroupId), existingGroupId, existingTabId),
          })
          if (selector) {
            const wv = webviewOf(existingTabId)
            if (wv) {
              try {
                void wv.executeJavaScript(buildJumpToElementScript(selector))
              } catch {
                pendingJumpsRef.current.set(existingTabId, selector)
              }
            } else {
              pendingJumpsRef.current.set(existingTabId, selector)
            }
          }
          return existingTabId
        }
      }

      // ref computed on the spot (tab identity is tabKey); after opening, return the tab id directly — browser.open names it by this
      const ref: TabRef = { kind: 'web', url: targetUrl, key: newWebKey() }
      const tabId = tabKey(ref)
      if (selector) {
        pendingJumpsRef.current.set(tabId, selector)
      }
      const opened = openInGroup(s.docArea, s.docArea.focus, ref, Date.now(), undefined, (id) => nodeById(s, id)?.goalId ?? null)
      // Any tab opened while the current tab group is active counts as part of the current tab group
      const owner = s.activeGoalId || PUBLIC_OWNER
      set({ ...s, docArea: withOwners(opened, claimTab(opened.tabOwners, owner, tabId)) })
      return tabId
    },
    [getLatest, set],
  )

  /**
   * Open a browser tab **owned by an agent**.
   *
   * Same tab entity as openWebTab (same TabRef / WebTabLayer / TabBar); the
   * only differences:
   * - ref carries `owner:'agent' + agentId`, webview persists
   *   `persist:agent-{agentId}` (see WebPage);
   * - same agent + same URL reuses one, no duplicate opening;
   * - landing: the current focus slot is on the agent page → first switch the
   *   tab bar to side-pane form (openAgentPane), the right column body is this
   *   web page; not on the agent page → land **quietly** in the tab bar, do not
   *   touch activation, do not grab focus; the user still reading the document
   *   keeps reading.
   *
   * Ownership uses PUBLIC_OWNER: browser scope is split by agent and must not be
   * filtered out by 'goal' — otherwise switching goal makes this tab disappear
   * from the bar, and browser.* cannot get a persistent guest either.
   */
  const openAgentWebTab = useCallback(
    (agentId: string, url: string): { tabId: string; revealed: boolean } => {
      if (!isSafeAgentBrowserScope(agentId)) {
        throw new Error('智能体作用域 id 不合法，不能开浏览器页签：' + agentId)
      }
      const targetUrl = normalizeWebInput(url)
      if (!targetUrl) throw new Error('要给出网址：api.browser.open("https://…")')
      const s = getLatest()
      const onAgentPage = Boolean(agentPageTabOf(s))

      // One per scope + one per URL; if already open, reuse (and conveniently put it back in the side pane within the agent page)
      for (const g of s.docArea.groups) {
        const existing = g.tabs.find(
          (t) => isAgentWebTabOf(t.ref, agentId) && normalizeWebInput(t.ref.url) === targetUrl,
        )
        if (existing) {
          noteAgentWebTab(agentId, existing.id)
          if (onAgentPage && g.id === s.docArea.focus) {
            setAgentPaneTab(existing.id)
            openAgentPane(existing.id)
          }
          return { tabId: existing.id, revealed: onAgentPage && g.id === s.docArea.focus }
        }
      }

      const ref: TabRef = { kind: 'web', url: targetUrl, key: newWebKey(), owner: 'agent', agentId }
      const tabId = tabKey(ref)
      const silent = openInGroup(
        s.docArea,
        s.docArea.focus,
        ref,
        Date.now(),
        undefined,
        (id) => nodeById(s, id)?.goalId ?? null,
        false,
        false,
      )
      const withOwned = withOwners(silent, claimTab(silent.tabOwners, PUBLIC_OWNER, tabId))
      set({ ...s, docArea: withOwned })
      noteAgentWebTab(agentId, tabId)

      // The side pane attaches to the chat page: open the right column first and place this tab there; non-chat pages never touch the layout
      if (onAgentPage) {
        setAgentPaneTab(tabId)
        openAgentPane(tabId)
      }
      return { tabId, revealed: onAgentPage }
    },
    [getLatest, set],
  )

  /** Open a blank tab */
  const openBlankTab = useCallback((): string => {
    const s = getLatest()
    const ref: TabRef = { kind: 'blank', key: newBlankKey() }
    const opened = openInGroup(s.docArea, s.docArea.focus, ref, Date.now())
    // Any tab opened while the current tab group is active counts as part of the current tab group
    const owner = s.activeGoalId || PUBLIC_OWNER
    set({ ...s, docArea: withOwners(opened, claimTab(opened.tabOwners, owner, tabKey(ref))) })
    return tabKey(ref)
  }, [getLatest, set])

  /** Write the current address back into the tab (when the main frame navigates): restart returns to the page left at */
  const commitWebUrl = useCallback(
    (tabId: string, url: string) => {
      const s = getLatest()
      const tab = findTab(s.docArea, tabId)
      if (!tab || tab.ref.kind !== 'web' || tab.ref.url === url) return
      set({ ...s, docArea: patchTab(s.docArea, tabId, { ref: { ...tab.ref, url } }) })
    },
    [getLatest, set],
  )

  // The two pushed by the main process (see electron/app/webSession): the new web tab to open, and the
  // app shortcut forwarded back from within the web page (focus inside the web page, the DOM layer cannot receive it, see guestKeyBridge).
  useEffect(() => {
    if (!isElectron()) return
    const browser = native().browser
    const offTab = browser.onOpenTab((url, wcId) => {
      // target=_blank in the agent browser: hand back to the same agent's browser tab (not landed as a user tab)
      const guest = (wcId !== undefined ? agentWebGuestOf(wcId) : null) ?? locateAgentWebGuest(getLatest(), wcId)
      if (guest) {
        // target=_blank may carry a non-normalizable address; on failure drop it, never land as a user tab
        try {
          openAgentWebTab(guest.agentId, url)
        } catch (err) {
          console.warn('[agent-web] 未能接住新页签', err)
        }
        return
      }
      openWebTab(url)
    })
    // Keys pressed while focus is in the web tab go through the dedicated channel (see guestKeyBridge): upstream pushes the forwarded set, downstream synthesizes keydown
    const offKeys = attachGuestKeyBridge()
    return () => {
      offTab()
      offKeys()
    }
  }, [openWebTab, openAgentWebTab, getLatest])

  /**
   * Reverse linkage when the whole document area is closed: if the goal has no
   * active document anymore, remove the goal-level mentor tab. Sub-agent tabs
   * are kept, so background tasks are not interrupted by document-area
   * operations.
   */
  const closeAgentTabsForGoals = useCallback((s: LearnStore, goalIds: readonly string[]): LearnStore => {
    const removed = removeAgentTabsOfGoals(s.agentTabs ?? [], s.agentActiveTab ?? null, new Set(goalIds))
    return withAgentTabs(s, removed.tabs, removed.active)
  }, [])

  return {
    goalTabGroup,
    retargetGoal,
    retargetNode,
    openTab,
    openGoalGroup,
    activateTab,
    webMeta,
    patchWebMeta,
    pendingJumpsRef,
    openWebTab,
    openAgentWebTab,
    openBlankTab,
    commitWebUrl,
    closeAgentTabsForGoals,
  }
}

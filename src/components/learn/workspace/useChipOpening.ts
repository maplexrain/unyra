import { useCallback, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { LearnStore, TabRef, WebTabMeta } from '../../../learn/types'
import type { NodeRecord } from '../../../learn/v4/types'
import {
  activateIn,
  closeIn,
  focusedGroup,
  groupIdOfTab,
  isAnchorOutline,
  openAnchorOutline,
  openGroupedDoc,
  openInGroup,
  openOutlineTab,
  claimTab,
  PUBLIC_OWNER,
  refOwner,
  settle,
  withGroup,
  withOwners,
} from '../../../learn/groups'
import { tabKey, tabNodeId, tabTitle, newWebKey, newDraftKey, makeTab, fileNameOf } from '../../../learn/tabs'
import { getAllNodes, getNode, getParent } from '../../../learn/v4/selectors'
import { normalizeKey } from '../../../learn/v4/view'
import { nodePathOf, resolveNode } from '../../../learn/paths'
import { normalizeWebInput } from '../../../learn/webUrl'
import { tabRefFromChip, wsChipUserRel } from '../../../learn/chipRef'
import type { ChipPayload } from '../../../lib/docChip'
import { userAbsPath } from '../../../lib/storage'
import { isWeb } from '../../../lib/native'
import { pickLocalFiles } from '../../../lib/localFiles'
import { addLocalFile } from '../../../learn/localfiles'
import { nodeDocPath } from '../../../learn/store/assets'
import { wsRefOfRel, wsRelOfTab } from '../../../learn/workspace'
import type { ExamBridgeApi } from '../../../learn/useExamBridge'
import { t } from '../../../i18n'

/** Host capabilities and neighboring actions needed for chip references and in-place opening */
export interface ChipOpeningDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  onToast: (msg: string) => void
  openTab: (ref: TabRef, preferredView?: import('../../../learn/types').DocView) => void
  activateTab: (tabId: string) => void
  openWebTab: (url: string, selector?: string) => string
  /** Jump to a node = open its teaching doc (switchNode in useTabOpening) */
  selectNode: (nodeId: string) => void
  exam: ExamBridgeApi
  retargetNode: (s: LearnStore, nodeId: string) => LearnStore
  setOutlineFocus: Dispatch<SetStateAction<{ nodeId: string; nonce: number } | null>>
  onNewGoal: () => void
  /** Live title for web tabs (carried in the drag payload, see host webMetaRef refill) */
  webMetaRef: RefObject<Record<string, WebTabMeta>>
  examTabTitle: (examId: string, attemptId: string) => string | undefined
}

/* ---------- Chip references and in-place opening (reference click in messages, drag into document area, in-place button on blank page) ---------- */
export function useChipOpening({
  getLatest,
  set,
  onToast,
  openTab,
  activateTab,
  openWebTab,
  selectNode,
  exam,
  retargetNode,
  setOutlineFocus,
  onNewGoal,
  webMetaRef,
  examTabTitle,
}: ChipOpeningDeps) {
  /**
   * Reference handed over when a tab is dragged into the chat input (see ChipPayload in
   * lib/chipSyntax): carries every field the host knows — nodeId avoids reverse lookup on
   * open, path feeds the mentor's doc.* API and the #[{…}] text form, title is the display
   * name. Web tabs can also drag out a reference: a web chip.
   */
  const tabDocPayload = useCallback((ref: TabRef): ChipPayload | null => {
    const s = getLatest()
    const title = tabTitle(ref, (id) => getNode(s, id)?.title, examTabTitle, (vid) => getNode(s, vid)?.title ?? s.videos?.find((v) => v.id === vid)?.title)
    if (ref.kind === 'local') return { type: 'local', path: ref.path, title }
    // Internal workspace file: the ws-type reference carries the disk path (both chipRef spellings accepted) and nodeId,
    // click avoids reverse lookup by path; 'cannot be treated as an external file' at the reference layer means **not local type**
    if (ref.kind === 'ws') {
      return { type: 'ws', path: wsRelOfTab(s, ref) ?? undefined, nodeId: ref.nodeId, title }
    }
    if (ref.kind === 'web') {
      // The start page has nothing referenceable; a web reference carries URL and live title (chipLabel falls back to the domain when no title is available)
      if (!ref.url) return null
      const m = webMetaRef.current[tabKey(ref)]
      return { type: 'web', url: ref.url, ...(m?.title ? { title: m.title } : {}) }
    }
    if (ref.kind === 'exam') {
      return { type: 'attempt', nodeId: ref.nodeId, examId: ref.nodeId, attemptId: ref.attemptId, title }
    }
    // System pages (settings/usage/memory/mentor settings/new goal) have no referenceable chip form: no reference drags out of the document area;
    // New-file tabs have none either — they have no landing yet; referencing a 'file that does not exist' is meaningless
    if (
      ref.kind === 'video' ||
      ref.kind === 'sponsors' ||
      ref.kind === 'vim' ||
      ref.kind === 'settings' ||
      ref.kind === 'pluginPage' ||
      ref.kind === 'user' ||
      ref.kind === 'terminal' ||
      ref.kind === 'classroom' ||
      ref.kind === 'outline' ||
      ref.kind === 'agentTeam' ||
      ref.kind === 'knowledge' ||
      ref.kind === 'usage' ||
      ref.kind === 'schedule' ||
      ref.kind === 'mind' ||
      ref.kind === 'agentProfile' ||
      ref.kind === 'prompt' ||
      ref.kind === 'blank' ||
      ref.kind === 'draft'
    )
      return null
    const docPath = (kind: 'teaching' | 'note', note?: string): string | undefined =>
      nodeDocPath(s, ref.nodeId, { kind, ...(note ? { note } : {}) }) ?? undefined
    if (ref.kind === 'teach') return { type: 'doc', nodeId: ref.nodeId, path: docPath('teaching'), title }
    if (ref.kind === 'note') {
      const noteTitle = getNode(s, ref.nodeId)?.title ?? title
      return { type: 'note', nodeId: ref.nodeId, note: noteTitle, title: noteTitle }
    }
    const superTitle = getNode(s, ref.nodeId)?.title ?? title
    return { type: 'super', nodeId: ref.nodeId, name: superTitle, title: superTitle }
  }, [getLatest, examTabTitle])

  /**
   * Click a chip reference: node types open a tab (cannot open = reference expired, say so);
   * the exam source has no tab form — it pops the exam window (the same entry as the 'exam'
   * one in the resource explorer).
   *
   * Returns the id of the tab it opened / activated, `''` when the open was handled without a tab
   * (an exam window, or WebUI handing a web link to the system browser), and null when nothing
   * opened (expired reference). The side-pane path (workspace/openIntoSidePane) uses that id
   * **instead of re-deriving "which tab is active now" from the store** — a store write in the
   * same click can leave activation somewhere else, and the pane then had nothing to show.
   */
  const openChip = useCallback(
    (p: ChipPayload): string | null => {
      const s = getLatest()
      // Classroom nodes have no chip form (tabDocPayload intentionally omits it), but delivery registrations and mentor handles carry the classroom
      // uuid: if nodeId recognizes the classroom, open the classroom tab directly — falling through to the document reverse lookup would only misreport 'already gone'
      if (p.nodeId && p.nodeId.startsWith('classroom')) {
        const cl = getNode(s, p.nodeId)
        if (
          cl?.kind === 'classroom' ||
          (cl?.kind === 'file' && (cl as NodeRecord<'file'>).data.viewer === 'classroom')
        ) {
          const ref: TabRef = {
            kind: 'classroom',
            nodeId: cl.id,
            ...(p.goalId || s.activeGoalId ? { goalId: p.goalId || s.activeGoalId || undefined } : {}),
          }
          openTab(ref)
          return tabKey(ref)
        }
      }
      if (p.type === 'exam' && !p.attemptId) {
        const row = getNode(s, p.examId ?? '')
        if (!row || row.kind !== 'exam') {
          onToast(t('这场试卷已经不在了'))
          return null
        }
        if (exam.live && exam.live.examId !== row.id) {
          onToast(t('有一场考试正在进行，先把它考完或放弃'))
          exam.reveal()
          return null
        }
        const host = getParent(s, row.id)
        if (host) selectNode(host.id)
        exam.openExam(row.id)
        // Handled, but not as a tab: '' tells the side pane not to look for one
        return ''
      }
      if (p.type === 'web' && p.url) {
        const targetUrl = normalizeWebInput(p.url)
        const group = focusedGroup(s.docArea)
        const existingTab = group?.tabs.find(
          (t) => t.ref.kind === 'web' && normalizeWebInput(t.ref.url) === targetUrl,
        )
        if (existingTab) {
          activateTab(existingTab.id)
          return existingTab.id
        }
        const openedId = openWebTab(targetUrl)
        // '' means the open was handed to the system browser (WebUI has no in-app browser)
        return openedId
      }
      const ref = tabRefFromChip(s, p)
      if (ref) {
        openTab(ref)
        return tabKey(ref)
      }
      /*
              On open failure, do not report 'already gone' right away — **the path spellings may
              differ**. The chip path expects a disk file path (docs/…/teaching.md), while delivery
              registrations (files[].path in api.delivery.submit) and hand-written chips often write
              a **node path** like 'goal/node', possibly trailing a document-type word such as
              '/teaching' or '/handout'. When the two do not match, a document that exists still misreports
              as expired.

              Fall back to resolving as a node path once: strip the trailing type word, try goal by
              goal (dozens of nodes; one run on click is fine). If resolved, open its teaching doc.
            */
      if (p.type === 'doc' && p.path) {
        const wanted = p.path.replace(/\/(教学|讲义|笔记|大纲|试卷|考试|试卷记录|作答记录)$/, '')
        const normPathStr = (v: string): string => v.replace(/\\/g, '/').trim().replace(/\/+$/, '')
        const targetGoalId = p.goalId || s.activeGoalId
        // 1. If a clear goal scope exists (or the current active goal), search within it first to avoid pointer confusion among same-named nodes across goals
        if (targetGoalId) {
          const exactInGoal = getAllNodes(s).find(
            (n) => n.goalId === targetGoalId && normPathStr(nodePathOf(s, targetGoalId, n.id)) === normPathStr(wanted),
          )
          if (exactInGoal) {
            const opened: TabRef = { kind: 'teach', nodeId: exactInGoal.id }
            openTab(opened)
            return tabKey(opened)
          }
          const byTitleInGoal = getAllNodes(s).find(
            (n) => n.goalId === targetGoalId && (normPathStr(n.title) === normPathStr(wanted) || (n.data as { key?: string }).key === normalizeKey(wanted) || n.id === wanted),
          )
          if (byTitleInGoal) {
            const opened: TabRef = { kind: 'teach', nodeId: byTitleInGoal.id }
            openTab(opened)
            return tabKey(opened)
          }
          const gotInGoal = resolveNode(s, { goalId: targetGoalId, currentNodeId: s.activeNodeId }, wanted)
          if (gotInGoal.ok) {
            const opened: TabRef = { kind: 'teach', nodeId: gotInGoal.value.id }
            openTab(opened)
            return tabKey(opened)
          }
        }
        // 2. Fall back to cross-goal search (skip targetGoalIds already checked)
        const exact = getAllNodes(s).find(
          (n) => (!targetGoalId || n.goalId !== targetGoalId) && !!n.goalId && normPathStr(nodePathOf(s, n.goalId, n.id)) === normPathStr(wanted),
        )
        if (exact) {
          const opened: TabRef = { kind: 'teach', nodeId: exact.id }
          openTab(opened)
          return tabKey(opened)
        }
        for (const g of s.goals) {
          if (g.id === targetGoalId) continue
          const got = resolveNode(s, { goalId: g.id, currentNodeId: null }, wanted)
          if (got.ok) {
            const opened: TabRef = { kind: 'teach', nodeId: got.value.id }
            openTab(opened)
            return tabKey(opened)
          }
        }
        // 3. If still not found in the node tree but the path has a physical file extension (e.g. .md), try the workspace reverse lookup first, then local file fallback
        if (/\.[a-z0-9]{1,8}$/i.test(p.path)) {
          const wsRel = wsChipUserRel(s, p.path, targetGoalId ?? undefined, p.nodeId)
          const wsRef = wsRel ? wsRefOfRel(s, wsRel) : null
          if (wsRef) {
            openTab(wsRef)
            return tabKey(wsRef)
          }
          const fileNorm = p.path.replace(/\\/g, '/')
          const isAbs = /^[a-zA-Z]:[/\\]|^[/\\]{2}|^\//.test(fileNorm)
          const abs = isAbs ? fileNorm : (userAbsPath(fileNorm) ?? fileNorm)
          const opened: TabRef = { kind: 'local', path: abs, title: fileNameOf(p.path) }
          openTab(opened)
          return tabKey(opened)
        }
      }
      if (p.type === 'ws' && p.path) {
        // ws-type fallback: if it is an absolute path, try opening as a local file
        const isAbs = /^[a-zA-Z]:[/\\]|^[/\\]{2}|^\//.test(p.path)
        if (isAbs) {
          const opened: TabRef = { kind: 'local', path: p.path, title: p.title ? fileNameOf(p.title) : fileNameOf(p.path) }
          openTab(opened)
          return tabKey(opened)
        }
      }
      if (p.type === 'attempt') {
        onToast(t('这次考试记录已经不在了'))
        return null
      }
      if (p.type === 'exam') {
        onToast(t('这场试卷已经不在了'))
        return null
      }
      onToast(t('这条引用对应的文档已经不在了'))
      return null
    },
    [getLatest, openTab, openWebTab, activateTab, selectNode, exam, onToast],
  )

  /**
   * Open a reference into the given group. The tab strip (TabBar's onDropChip) and chip drop
   * targets anywhere in the body share this path — dropping onto the document area opens
   * directly, without aiming for the narrow tab strip.
   */
  const openChipInGroup = (groupId: string) => (p: ChipPayload) => {
    const s = getLatest()
    const rawRef = tabRefFromChip(s, p)
    if (!rawRef) return
    let ref = rawRef
    const initialNodeId = tabNodeId(ref)
    const initialNode = initialNodeId ? getNode(s, initialNodeId) : undefined
    if (ref.kind === 'outline' && initialNode) {
      const goal = s.goals.find((g) => g.id === initialNode.goalId)
      if (goal && goal.rootNodeId !== null && ref.nodeId !== goal.rootNodeId) {
        setOutlineFocus({ nodeId: ref.nodeId, nonce: Date.now() })
        ref = { kind: 'outline', nodeId: goal.rootNodeId ?? ref.nodeId }
      }
    }
    const nodeId = tabNodeId(ref) || (ref.kind === 'local' && ref.fileNodeId ? ref.fileNodeId : null)
    const base = nodeId ? retargetNode(s, nodeId) : s
    const goalOf = (id: string) => getNode(base, id)?.goalId ?? null
    /** 'Goal → root node': second hop of the group-anchor criterion (see isAnchorOutline in groups/tabs) */
    const rootOf = (goalId: string) => {
      const g = base.goals.find((x) => x.id === goalId)
      return g ? g.rootNodeId || g.id : null
    }
    /*
     * Same dispatch as openTab: group-associated documents (teaching doc / internal workspace
     * file) first go through its 'group' — wherever the drop lands, the document enters that
     * pane (into passes groupId; a group can span several panes, see the note in
     * groups/goals); group-anchor outline rejoins with its docking group; stage outline and
     * other tabs use the normal open path. Local file tabs have no nodeId field and cannot be
     * treated as group-associated documents; they only borrow nodeId to switch goal.
     */
    const docArea =
      nodeId && ref.kind !== 'outline' && ref.kind !== 'local'
        ? openGroupedDoc(base.docArea, ref as TabRef & { nodeId: string }, rootOf(goalOf(nodeId) ?? ''), goalOf, Date.now(), undefined, groupId)
        : ref.kind === 'outline'
          ? isAnchorOutline(ref, goalOf, rootOf)
            ? openAnchorOutline(base.docArea, groupId, ref, goalOf, Date.now())
            : openOutlineTab(base.docArea, groupId, ref, goalOf, Date.now())
          : openInGroup(base.docArea, groupId, ref, Date.now(), undefined, goalOf)
    /*
     * Register ownership (same line as openTab): a tab opened while the current tab group is
     * active belongs to the current tab group.
     */
    const derivedOwner = refOwner(ref, goalOf)
    const owner =
      (ref as { goalId?: string }).goalId ||
      (derivedOwner && derivedOwner !== PUBLIC_OWNER ? derivedOwner : null) ||
      base.activeGoalId ||
      PUBLIC_OWNER
    set({ ...base, docArea: withOwners(docArea, claimTab(docArea.tabOwners, owner, tabKey(ref))) })
  }

  /**
   * Replace-open a goal tab in the current blank tab in place; if the goal already exists,
   * jump to it directly and close the current blank tab.
   */
  const openInPlace = useCallback(
    (groupId: string, currentTabId: string, targetRef: TabRef) => {
      const s = getLatest()
      const targetId = tabKey(targetRef)
      const existingGroup = groupIdOfTab(s.docArea, targetId)
      if (existingGroup) {
        // If it already exists: jump to it and close this blank tab
        let docArea = closeIn(s.docArea, groupId, currentTabId, 'self')
        const targetGroup = groupIdOfTab(docArea, targetId)
        if (targetGroup) {
          docArea = activateIn(docArea, targetGroup, targetId)
        }
        const nodeId = tabNodeId(targetRef)
        const base = nodeId ? retargetNode(s, nodeId) : s
        set({ ...base, docArea })
        return
      }
      // Does not exist: open quickly in this tab (replace the current tab)
      const docArea = settle(
        withGroup(s.docArea, groupId, (g) => ({
          ...g,
          tabs: g.tabs.map((t) => (t.id === currentTabId ? makeTab(targetRef, t.createdAt) : t)),
          active: targetId,
        })),
      )
      const nodeId = tabNodeId(targetRef)
      const base = nodeId ? retargetNode(s, nodeId) : s
      set({ ...base, docArea })
    },
    [getLatest, retargetNode, set],
  )

  const openWebInPlace = useCallback(
    (groupId: string, currentTabId: string) => {
      if (isWeb()) return
      openInPlace(groupId, currentTabId, { kind: 'web', url: '', key: newWebKey() })
    },
    [openInPlace],
  )

  const openNewGoalInPlace = useCallback(
    (_groupId: string, _currentTabId: string) => {
      onNewGoal()
    },
    [onNewGoal],
  )

  /**
   * New file: swap the current blank tab **in place** for a new-file tab (see draft in
   * learn/types).
   *
   * Why in place rather than a new tab: the user clicked the button on the 'new tab' page;
   * what they want is 'this page becomes a place to write', not 'one more tab with a blank
   * one still left'. This also preserves the rule 'one bar has only one new tab' — without
   * the swap, that placeholder stays.
   */
  const openNewFileInPlace = useCallback(
    (groupId: string, currentTabId: string) => {
      openInPlace(groupId, currentTabId, { kind: 'draft', key: newDraftKey() })
    },
    [openInPlace],
  )

  const pickLocalInPlace = useCallback(
    async (groupId: string, currentTabId: string) => {
      const paths = await pickLocalFiles()
      if (!paths.length) return
      const s = getLatest()
      let next = { ...s, localFiles: addLocalFile(s.localFiles, paths[0], Date.now()) }
      for (let i = 1; i < paths.length; i++) {
        next = { ...next, localFiles: addLocalFile(next.localFiles, paths[i], Date.now() + i) }
      }
      const firstRef: TabRef = { kind: 'local', path: paths[0] }
      const firstId = tabKey(firstRef)
      const existingGroup = groupIdOfTab(next.docArea, firstId)
      let docArea = next.docArea
      if (existingGroup) {
        docArea = closeIn(docArea, groupId, currentTabId, 'self')
        const targetGroup = groupIdOfTab(docArea, firstId)
        if (targetGroup) {
          docArea = activateIn(docArea, targetGroup, firstId)
        }
      } else {
        docArea = settle(
          withGroup(docArea, groupId, (g) => ({
            ...g,
            tabs: g.tabs.map((t) => (t.id === currentTabId ? makeTab(firstRef, t.createdAt) : t)),
            active: firstId,
          })),
        )
      }
      let at = Date.now() + 10
      for (let i = 1; i < paths.length; i++) {
        docArea = openInGroup(docArea, groupId, { kind: 'local', path: paths[i] }, at++, undefined, (id) => getNode(next, id)?.goalId ?? null)
      }
      set({ ...next, docArea })
    },
    [getLatest, set],
  )

  return {
    tabDocPayload,
    openChip,
    openChipInGroup,
    openInPlace,
    openWebInPlace,
    openNewGoalInPlace,
    openNewFileInPlace,
    pickLocalInPlace,
  }
}

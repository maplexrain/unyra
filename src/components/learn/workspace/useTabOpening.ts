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

/** 打开与跳转需要的宿主能力（晚绑定把手由宿主先声明、这里回填，见各自说明） */
export interface TabOpeningDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  setSidebarOpen: Dispatch<SetStateAction<boolean>>
  setOutlineFocus: Dispatch<SetStateAction<{ nodeId: string; nonce: number } | null>>
  /** useAgent / examTools 在本 hook 之前就要拿到的打开器把手（见宿主的声明位） */
  openTabRef: RefObject<(ref: TabRef, preferredView?: DocView, opts?: { activity?: boolean }) => void>
  openSettingsRef: RefObject<() => void>
  /** 结构页已移除：用户再点「大纲 / 结构」时改为弹节点宇宙浮层 */
  onOpenTopology?: (goalId: string, nodeId?: string) => void
}

/**
 * 一枚页签当前归哪个目标（按页签 **id** 反查）。
 *
 * 与 groups/goals 的 refOwner 同一份判据，只是那边收的是 TabRef、这里收的是 id。
 * 归属表里查不到时退回现算（页签自己带着 nodeId），保证「这个页签是不是本目标的」
 * 永远有答案——拿不准时按「不是」算，于是切目标照样会把它收起来。
 */
function ownerOfTabId(s: LearnStore, tabId: string, owners: TabOwners): string {
  for (const [owner, ids] of Object.entries(owners)) if (ids.includes(tabId)) return owner
  const tab = findTab(s.docArea, tabId)
  return tab ? refOwner(tab.ref, (nodeId) => nodeById(s, nodeId)?.goalId ?? null) : PUBLIC_OWNER
}

/**
 * 焦点格此刻是不是停在智能体页，返回那一枚聊天页签。
 *
 * browser.* 打开页签时只看这条：在聊天页 → 把 tab 栏切到副栏形态并把这枚页签放进去；
 * 不在聊天页 → 静默落到页签栏，不改激活、不打断阅读。
 */
function agentPageTabOf(s: LearnStore): LearnTab | null {
  const g = focusedGroup(s.docArea)
  const tab = g?.tabs.find((t) => t.id === g.active) ?? null
  return tab?.ref.kind === 'agentTeam' ? tab : null
}

/**
 * 打开与跳转：文档区「现在看什么」的全部写入口。
 *
 * - openTab 是唯一入口（三种页签同一条路），retargetNode/retargetGoal/goalTabGroup
 *   是七条导航路的单点汇合（文档区、agent 页签、侧栏、链接、chip 全走这里）；
 * - 内置浏览器的网页页签（webMeta 活信息、开签、地址回写）也在这条域里；
 * - 目标页签组的整组切换（顶栏菜单 / 侧栏）与它的缓存清理。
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
   * 目标页签组：**切到某个目标**时把文档区挪到那个目标的那一套页签上。
   *
   * 需求原文：「资源管理器的目标节点的文字原本是点击打开教学文档，重构为点击创建一个 tab 组，
   * 所有当前目标下的任何层级的文档文件打开都会被 tab 组记录」——落地成这条规则：
   *
   * - 目标自己的页签**一直在文档区里开着**（不是切走就关掉），切目标只是换一套**看得到的**；
   * - 因此切回来时「前一回在这个目标里看的那些文档」原样还在；
   * - 首次切到某个目标时，把它的**大纲页**开成页签，同时补齐智能体团队固定页签；
   *   打开组（`preferAgent`）时默认激活智能体页签，结构页签永远排在它后面。
   *
   * 落点是**焦点格**（与 openTab 同一条口径）：切目标不动分屏布局，
   * 只在当前那一格里换文档——用户分好的左右两半不该被一次切目标打散。
   *
   * `toOutline`（点侧栏里那个目标的标题）时**焦点落在大纲上**；`preferAgent` 优先，
   * 两者同时给时以智能体为先，找不到团队页签才退回大纲。大纲页开在另一格里时
   * 就切到那一格（不重开第二枚，与 openTab 同一条规矩）。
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
       * 打开组时无论团队页签是否已经存在，都过一遍 ensure：它会把系统固定页签重排成
       * 「智能体在结构之前」。旧存档里顺序相反时，靠这一下纠正，而不是只在新建时排。
       */
      if (!home || opts.preferAgent) {
        docArea = ensureGoalAgentTeamTab(docArea, goalId, Date.now(), {
          targetGroupId: anchorGroup,
          ...(opts.preferAgent ? { activate: true } : {}),
        })
      }
      /*
       * 切目标时的落点**必须落在本目标自己的智能体页上**。
       *
       * 原先这里是「本目标名下第一枚页签」，而一枚目标的大纲可能排在它自己的智能体页
       * 之前（`orderSystemPinnedTabs` 只把**第一枚** agentTeam 提前，别的目标的团队页夹在
       * 中间时，本目标的顺序就乱了）——于是「切到 b」落在一枚 outline 上，`settle` 修 active
       * 时又挑「组里第一枚 agentTeam」，那一枚往往是 a 的：眼前当场变成 a 的会话，
       * activeGoalId 还是 b（用户 2026-12-02 二次报障的现场）。
       *
       * 所以这里先把团队页签补齐（没有就开一张，不抢激活），再只认 `teamId`。
       */
      if (!docArea.groups.some((g) => g.tabs.some((t) => t.id === teamId))) {
        docArea = ensureGoalAgentTeamTab(docArea, goalId, Date.now(), { targetGroupId: anchorGroup })
      }
      if (opts.preferAgent) {
        /*
         * 打开一个目标页签组时，默认落在「智能体」页签上：这里是入口，也是用户要看的协作面。
         * 团队页签可能已在别的分屏格里（固定区不保证只在焦点格），优先在它所在格激活，
         * 找不到时才退回大纲——不为了激活而把第二枚团队页签开出来。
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
            // 本目标在这一格里有自己的智能体页就用它（团队页签全局只有一枚，见 tabs 的 tabKey）；
            // 没有这一枚时留在原地，不拿别目标的团队页顶到眼前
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
      // 「这个目标最近被看到的是哪个节点」：发送目标（agentView.nodeId）与忙态标记都读它。
      // 写在 retargetNode 里而不是每个调用方——closeTab 的落点也走这里，漏了它就会偏一格。
      goalFocusByGoal.set(node.goalId, node.id)
      // 目标级导师页签：开好、置前，并把页签的会话对齐到这一刻的落点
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
       * 目标页签组：**只有目标真的换了**才动文档区。
       *
       * 同一个目标里换节点（点教学文档、点笔记、点大纲里的另一个节点）时页签栏本来就
       * 停在那一套上，再切一次会把用户刚点开的那份文档顶掉——所以判据是与上一刻的
       * activeGoalId 比，而不是「这次落点在哪个目标」。
       */
      const goalChanged = s.activeGoalId !== node.goalId
      const withGoalTabs = (next: LearnStore): LearnStore =>
        goalChanged ? goalTabGroup(next, node.goalId) : next
      if (conv && conv.goalId === node.goalId) {
        if (node.id === tabbed.activeNodeId && tabbed.activeGoalId === node.goalId) return withGoalTabs(tabbed)
        return withGoalTabs({ ...tabbed, activeGoalId: node.goalId, activeNodeId: node.id })
      }
      /*
       * ensureConversation 只调一次：目标里一段对话都没有时它会**新建**一段，
       * 调两次就会建出两段不同的（各带一个 uuid），而 store 里只留了前一段、
       * activeConversationId 却是后一个——对话栏于是指向一段不存在的对话，一片空白。
       * 页签里记的会话也一并对齐到新建的这段（upsert 时它还没有会话）。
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
   * 打开（或激活）一个页签：文档区「现在看什么」的唯一入口。
   *
   * 三种页签走同一条路：节点的教学文档、节点的某一份笔记、磁盘上的本地文件。
   * 页签本身只记「指向什么」（见 learn/types 的 TabRef），要打开的东西是否还存在
   * 由这里判——指向一个已经删掉的节点时静默返回，而不是开出一个空白页签。
   *
   * 节点类页签顺着把「当前节点」也挪过去（见 retargetNode）；
   * touchNode 也在这里记「最近学习 / 学习次数」——打开一个知识点是这两件事的唯一入口。
   * 本地文件页签不碰节点：它不属于任何目标，对话栏继续说上一个节点的事。
   *
   * 落在**焦点格**里（见 groups 的 openInGroup）：那一格是用户最后点过的地方，
   * 「新开一份文档」理应开在他正在看的那一格；已经在别格开着的则切过去，不再开第二份。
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
       * 本地文件页签先认「这是不是某张文件卡」：资源管理器、关联跳转、chip 常常只带路径。
       * 认出来就补上 fileNodeId / goalId，页签才会读节点上的标注与 OCR 缓存，
       * 而不是以一枚普通外部文件页签重新识别一遍（用户看到的就是「缓存没了」）。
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
       * 结构页已经删掉：所有「打开大纲 / 结构」的旧入口都改成弹节点宇宙浮层。
       * 组锚的那枚 outline 仍由分组的纯函数在后台维护，但用户不再看得到它。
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
      // 游离笔记的页签：nodeId 放的是笔记自己的 id，对不上节点、却对得上游离池 = 合法页签
      //（与绑定笔记同一套用法，差别只是没有那条关系线——见 workspace/panes 的 noteEntityOf）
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
       * 副栏形态的**守栏**（用户 2026-12-02：副栏形态下加页签会把形态打回顶栏）：
       * 判据与理由全在 paneOpenGuard；这里只负责开完之后的两步副作用——
       * 把全局激活（连同打开时被 retarget 走的目标 / 节点 / 会话）还原回本格聊天页，
       * 再把新页签交给副栏自己的激活。设置页照旧直通。
       */
      const intoPane = paneOpenTarget(s.docArea, ref, getAgentPane().open)
      const nodeId = tabNodeId(ref)
      /*
       * 本地文件页签本身没有 nodeId（tabKey 用 fileNodeId / path），但文件节点点开的
       * 页签必须把激活节点与目标一起切到文件所属处；否则跨目标点开 HTML/文本时，
       * 页签落在旧目标的组里，资源管理器还高亮旧节点——看起来就是「跳到别的目标」。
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
       * 绑定的视频页签：打开它 = 把它所属目标的页签组一并打开（goalTabGroup 会开组锚），
       * 视频页签落进焦点格并登记在该目标名下，目标随之切过去——
       * 「打开学习视频会一并打开学习目标对应的 tab 组」。组锚关闭（整组关闭）时
       * 它随组一起消失，下次打开按需重开。没绑定的、或绑定目标已不在的，走下面的普通开法（公共页签）。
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
           * 「真正打开 tab 组」= 与打开这个目标的一份文档**同一套语义**（retargetNode）：
           * 当前节点/目标落到这个目标（顶栏的目标名读的是 activeNode 的目标——只写
           * activeGoalId 不写 activeNodeId，目标名会一直空着）、目标级
           * 导师页签开好置前。落点节点用「这个目标最近被看到的节点」，没有才是根。
           * 之后再补一次组锚开关：目标本来就活动着时 retargetNode 不切组，
           * 锚关着（组已关闭）的话这里只重新把大纲开出来。视频不是知识节点，不碰 touchNode。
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
       * 空笔记当场定下「源码（编辑）视图」：这个默认值是按正文现算的，
       * 而用户敲下第一个字它就翻回预览了（见 emptyNote 与 learn/tabs 的 viewOf）。
       */
      const startView: DocView | undefined =
        preferredView ?? (ref.kind === 'note' && emptyNote(s, makeTab(ref, 0)) ? 'source' : undefined)
      const goalOf = (id: string) => nodeById(base, id)?.goalId ?? (base.goals.some((g) => g.id === id) ? id : null)
      /** 「目标 → 根节点」：组锚判据的第二跳（见 groups/tabs 的 isAnchorOutline） */
      const rootOf = (goalId: string) => {
        const g = base.goals.find((x) => x.id === goalId)
        return g ? g.rootNodeId || g.id : null
      }
      /*
       * 三种页签三条路（判据与规矩全在 groups/tabs，这里只做分派）：
       * - 组锚（目标根节点的大纲）：带着停靠的整组一起归队（openAnchorOutline）；
       * - 阶段大纲（某个子节点的大纲入口）：只是一枚普通页签，开关都不牵动任何一组；
       * - 组关联的文档（教学文档、工作区内部文件）：先过它的「组」再进门
       *   （openGroupedDoc，需求原文见那边的文档串）。从大纲里点进来的那条路
       *   （OutlineView 的 onOpenNode）是恒等的——大纲就在焦点格，落回原处。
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
       * 登记归属（见 groups/goals）：只要在当前tab组激活时打开任意tab都视为当前tab组的一部分；
       * 若该页签自身硬绑定到其他目标（如点击侧栏其他目标的节点），则归属于目标自身。
       */
      const specificGoal = (ref as { goalId?: string }).goalId || (node ? node.goalId : null) || freeNote?.goalId || null
      const derivedOwner = refOwner(ref, goalOf)
      /*
       * 设置页、插件页、**单智能体设置页**与知识库归公共：它们是跟着人走的配置/应用页，
       * 不属于任何目标——挂到当前目标下的话，切一次目标就从栏上消失，用户会以为它关了。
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
       * 守栏：把全局激活还原回聊天页、新页签交给副栏（判据与理由见 paneOpenGuard）。
       * 只在新页签真的落在那一格时做——开在别格（焦点都走了）是「在那边开成页签」，副栏不抢。
       */
      if (intoPane) {
        const after = getLatest()
        const openedId = tabKey(ref)
        const home = after.docArea.focus === intoPane.groupId ? groupOf(after.docArea, intoPane.groupId) : null
        if (home && home.tabs.some((t) => t.id === openedId)) {
          set({
            ...after,
            /* 打开若把上下文一起挪走（别目标的文档会 retargetNode），连目标一起还原 */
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
  // 回填放在 effect 里（渲染期不许写 ref）：openTab 的身份随依赖变，每次渲染后换成最新的一份
  useEffect(() => {
    openTabRef.current = openTab
    // 普通「设置」入口永远先落常规；全局智能体入口会在 openTab 前显式切成 agent。
    openSettingsRef.current = () => openSettingsTab(openTab)
    setVimPageOpener(() => openTab({ kind: 'vim' }))
    return () => setVimPageOpener(null)
  }, [openTab])

  // 启动或首次挂载时：若已打开学习目标的「结构」页签尚未配齐同组「智能体团队」固定页签，自动为其补齐；
  // 当前目标组默认激活自己的智能体页签（用户口径：打开 tab 组默认看智能体）。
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
        // 旧存档可能仍是「结构 → 智能体」；ensure 的 reorderTabs 会把它纠正成智能体在前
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

  // 监听全局打开页签请求（例如 OCR 插件引导等）
  useEffect(() => {
    const onOpenGlobalTab = (e: CustomEvent<TabRef>) => {
      if (!e.detail) return
      // 程序化打开设置（PDF 的 OCR 引导等）一律先落常规分页；全局智能体有专门入口。
      if (e.detail.kind === 'settings') openSettingsTab(openTab)
      else openTab(e.detail)
    }
    window.addEventListener('moji:open-tab', onOpenGlobalTab as EventListener)
    return () => window.removeEventListener('moji:open-tab', onOpenGlobalTab as EventListener)
  }, [openTab])

  // 群消息推送点击：先打开对应目标的智能体团队页签；目标页签挂载后由 AgentSlot 选中群聊
  useEffect(
    () =>
      subscribeOpenGroupChat((req) => {
        openTab({ kind: 'agentTeam', goalId: req.goalId })
      }),
    [openTab],
  )

  /**
   * 点资源管理器里的**目标节点**：切到它的目标页签组，并默认落在「智能体」页签。
   *
   * 需求原文：「资源管理器的目标节点的文字原本是点击打开教学文档，重构为点击创建一个 tab 组」；
   * 现在再补一条：「每次打开 tab 组默认激活智能体 tab 页」。于是这里不再强制落大纲，
   * 目标组打开后显示的是智能体入口；结构页签仍在左侧固定区，随时可以点回。
   *
   * 具体做两件事：
   * 1. 把「当前目标」挪到它（retargetNode 一条路，对话栏/agent 页签都跟着对齐）；
   * 2. 把文档区切到它那一套页签上，并激活该组的智能体页签（见 goalTabGroup 的 preferAgent）——
   *    目标自己的页签在这个目标下都还在，切回来时原样可见。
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
   * 激活已经开着的一个页签（点页签栏）。
   *
   * 节点类页签顺着把「当前节点」也挪过去——点的是别个节点的标签页，看的、谈的都该是那个节点。
   * 以前这里只搬了 activeNodeId：跨目标切页签时对话栏还停在上一个目标的会话上，
   * 文档换了、Agent 说的还是别人家的事。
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
       * 点的是**别目标的智能体页签**（agentTeam / mind）：目标要跟着切过去。
       *
       * 智能体页里的会话按页签绑定的目标分桶（AgentTeamPage → AgentSlot 的 tabGoalId），
       * 而资源管理器、顶栏、页签栏读的是 store.activeGoalId——只激活页签不换目标，
       * 这两端当场分叉：页面在聊 a、资源管理器上却还亮着 b。
       */
      const pageGoal = goalToFollow(tab.ref, s.activeGoalId)
      const base = nodeId
        ? retargetNode(s, nodeId)
        : pageGoal && pageGoal !== s.activeGoalId
          ? retargetGoal(s, pageGoal)
          : s
      const wasActive = fromTab?.id === id && s.docArea.focus === group
      // activateIn 顺手把焦点挪到那一格：点别处的页签，接下来的动作（开文档、Ctrl+W）都该落在那一格
      set({ ...base, docArea: activateIn(base.docArea, group, id) })
      // 同一枚页签没有 activeTab 变化，单独唤醒侧栏完成重复定位。
      if (wasActive) requestReveal()
    },
    [getLatest, retargetNode, retargetGoal, set],
  )

  /**
   * 网页页签的**活信息**（会话内、不落盘）：标题、图标、加载态。页面事件推着走，
   * 页签栏与地址栏工具条读它；重启后由页面事件现学，learn/state 不挑这个字段。
   */
  const [webMeta, setWebMeta] = useState<Record<string, WebTabMeta>>({})
  const patchWebMeta = useCallback((id: string, p: Partial<WebTabMeta>) => {
    setWebMeta((prev) => {
      const base: WebTabMeta = prev[id] ?? { url: '', loading: false, canBack: false, canFwd: false, error: null }
      return { ...prev, [id]: { ...base, ...p } }
    })
  }, [])

  /** 待跳转选择器（url#selector 语法支持） */
  const pendingJumpsRef = useRef<Map<string, string>>(new Map())

  /**
   * 开一个网页页签：url 归一（learn/webUrl），空串 = 起始页（只有地址栏）。
   * 网页的弹窗 / target=_blank（主进程拦下来推回来的，见 electron/app/webSession）也落到这里。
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

      // 检查是否已经存在该网页页签（单例激活）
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

      // ref 当场算好（页签身份就是 tabKey），开完直接回页签 id——browser.open 靠它指名
      const ref: TabRef = { kind: 'web', url: targetUrl, key: newWebKey() }
      const tabId = tabKey(ref)
      if (selector) {
        pendingJumpsRef.current.set(tabId, selector)
      }
      const opened = openInGroup(s.docArea, s.docArea.focus, ref, Date.now(), undefined, (id) => nodeById(s, id)?.goalId ?? null)
      // 只要在当前tab组激活时打开任意的tab都视为当前tab组的一部分
      const owner = s.activeGoalId || PUBLIC_OWNER
      set({ ...s, docArea: withOwners(opened, claimTab(opened.tabOwners, owner, tabId)) })
      return tabId
    },
    [getLatest, set],
  )

  /**
   * 打开一枚**归某只 agent 所有**的浏览器页签。
   *
   * 与 openWebTab 是同一套页签实体（同一个 TabRef / WebTabLayer / TabBar），区别只有：
   * - ref 带 `owner:'agent' + agentId`，webview 落 `persist:agent-{agentId}`（见 WebPage）；
   * - 同一 agent、同一 URL 复用同一枚，不重复开；
   * - 落点：当前焦点格停在智能体页 → 先把 tab 栏切到副栏形态（openAgentPane），
   *   右列正文就是这枚网页；不在智能体页 → **静默**落进页签栏，不动激活、不抢焦点，
   *   用户还在读文档就继续读。
   *
   * 归属用 PUBLIC_OWNER：浏览器作用域按 agent 分，不该再被“目标”过滤掉——否则换个
   * 目标这枚页签就从栏上消失，browser.* 也拿不到常驻的 guest。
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

      // 同一作用域 + 同一网址只开一枚；已开着就复用（智能体页里顺手放回副栏）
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

      // 副栏依附在聊天页：先把右列打开放这枚页签；非聊天页绝不碰布局
      if (onAgentPage) {
        setAgentPaneTab(tabId)
        openAgentPane(tabId)
      }
      return { tabId, revealed: onAgentPage }
    },
    [getLatest, set],
  )

  /** 打开空白页签 */
  const openBlankTab = useCallback((): string => {
    const s = getLatest()
    const ref: TabRef = { kind: 'blank', key: newBlankKey() }
    const opened = openInGroup(s.docArea, s.docArea.focus, ref, Date.now())
    // 只要在当前tab组激活时打开任意的tab都视为当前tab组的一部分
    const owner = s.activeGoalId || PUBLIC_OWNER
    set({ ...s, docArea: withOwners(opened, claimTab(opened.tabOwners, owner, tabKey(ref))) })
    return tabKey(ref)
  }, [getLatest, set])

  /** 把当前地址回写进页签（主框架导航时）：重启回到离开时的那一页 */
  const commitWebUrl = useCallback(
    (tabId: string, url: string) => {
      const s = getLatest()
      const tab = findTab(s.docArea, tabId)
      if (!tab || tab.ref.kind !== 'web' || tab.ref.url === url) return
      set({ ...s, docArea: patchTab(s.docArea, tabId, { ref: { ...tab.ref, url } }) })
    },
    [getLatest, set],
  )

  // 主进程推来的两条（见 electron/app/webSession）：要开的新网页页签，与从网页里
  // 转发回来的应用快捷键（焦点在网页里时 DOM 层收不到，见 guestKeyBridge）。
  useEffect(() => {
    if (!isElectron()) return
    const browser = native().browser
    const offTab = browser.onOpenTab((url, wcId) => {
      // 智能体浏览器里的 target=_blank：接回同一 agent 的浏览器页签（不落成用户页签）
      const guest = (wcId !== undefined ? agentWebGuestOf(wcId) : null) ?? locateAgentWebGuest(getLatest(), wcId)
      if (guest) {
        // target=_blank 可能带不可归一地址；失败就丢掉，绝不落成用户页签
        try {
          openAgentWebTab(guest.agentId, url)
        } catch (err) {
          console.warn('[agent-web] 未能接住新页签', err)
        }
        return
      }
      openWebTab(url)
    })
    // 焦点在网页页签里的按键走专用通道（见 guestKeyBridge）：上行推转发集、下行合成 keydown
    const offKeys = attachGuestKeyBridge()
    return () => {
      offTab()
      offKeys()
    }
  }, [openWebTab, openAgentWebTab, getLatest])

  /**
   * 文档区全部关闭时的反向联动：目标已经没有活动文档，就移除目标级导师页签。
   * 子代理页签保留，让后台任务不因文档区操作被中断。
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

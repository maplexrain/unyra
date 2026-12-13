/*
 * useDocSaveFlow 的纯辅助层：磁盘路径、页签归属、冲突表这类不依赖 React 状态的计算。
 * 抽出来是为了让保存/关闭流程本身留在 hook 里，同时别把一个文件堆过体积红线。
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

/** 一枚页签指向的磁盘绝对路径：本地外部文件 = 它自己的 path；工作区内部文件 = 从节点工作区现推再换算。 */
export function diskPathOf(store: LearnStore, ref: TabRef): string | null {
  if (ref.kind === 'local') return ref.path
  if (ref.kind === 'ws') {
    const rel = wsRelOfTab(store, ref)
    return rel ? userAbsPath(rel) : null
  }
  return null
}

/** 宿主交给保存 / 关闭流程的能力与现成的派生值。 */
export interface DocSaveFlowDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  /** 立刻把 store 落盘（绕过 500ms 防抖），见 useLearnStore */
  flush: () => void | Promise<void>
  /** 落点变了之后把「当前节点 / 会话」跟过去（见 LearnWorkspace 的 retargetNode） */
  retargetNode: (s: LearnStore, nodeId: string) => LearnStore
  /**
   * 落点停在**别目标的智能体页签**上时，把「当前目标 / 会话」跟过去
   * （见 LearnWorkspace 的 retargetGoal；只换目标、不动页签，见 applyClose 的说明）
   */
  retargetGoal: (s: LearnStore, goalId: string) => LearnStore
  /** 试卷副本页签的标题（页签名的重名消歧要读它，见 LearnWorkspace 的 examTabTitle） */
  examTabTitle: (examId: string, attemptId: string) => string | undefined
  /** 全部页签（按布局顺序）：开着的本地文件清单与冲突的有效性都按它算 */
  tabs: LearnTab[]
  /** 暂存区（store.drafts）：「这个页签有没有没保存的改动」的唯一判据 */
  drafts: LearnStore['drafts']
  setDocSaving: (v: boolean) => void
  setDocSaveError: (v: string | undefined) => void
  setLocalSaved: Dispatch<SetStateAction<{ path: string; text: string } | null>>
  /** 焦点格那份文档的标题（保存成功的吐司要说「已保存『…』」） */
  docTitle: string
  /** 文档区「全部关闭」后，删除已经没有活动文档的目标导师页签；子代理由调用方自行保留 */
  onGoalsClosed?: (store: LearnStore, goalIds: readonly string[]) => LearnStore
  onToast: (msg: string) => void
}

/**
 * saveTab 的结果：新建文件那条路要走另存对话框，用户在对话框上按「取消」
 * 既不是失败、也绝不能当成「存成了」。
 */
export type SaveTabResult =
  | { ok: true }
  | { ok: false; canceled: true }
  | { ok: false; error: string }

/** 本地文件「有暂存且外部改过」的有效冲突表：没有暂存的冲突在外部直接同步，不算数。 */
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

/** 节点属于哪个目标；节点本身就是目标时返回它自己。 */
export function goalOfNodeInStore(store: LearnStore, nodeId: string): string | null {
  return nodeById(store, nodeId)?.goalId ?? (store.goals.some((g) => g.id === nodeId) ? nodeId : null)
}

/** 「目标 → 根节点」：组锚判据的第二跳（见 groups/tabs 的 isAnchorOutline）。 */
export function rootNodeOfGoal(store: LearnStore, goalId: string): string | null {
  const g = store.goals.find((x) => x.id === goalId)
  return g ? g.rootNodeId || g.id : null
}

/** 一枚页签引用属于哪个目标。 */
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

/** 开着的本地 / 工作区内部文件页签：主进程要盯的文件清单。 */
export function openLocalPathsOf(store: LearnStore, tabs: LearnTab[]): string[] {
  return tabs.flatMap((tab) => {
    const path = diskPathOf(store, tab.ref)
    return path ? [path] : []
  })
}

/** 关页签落点是否在页签栏上看得见：结构页不参与落点。 */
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
 * 关闭动作的本体：closeIn 算落点（那一格收了或换了激活项）、节点与会话跟着新落点走。
 *
 * 「落点」要在**关完之后**再读一次：那一格关空了就被收掉了（见 groups 的 dropEmpties），
 * 那时该看的是接管焦点的那一格显示什么，而不是一个已经不存在的组。
 *
 * 纯函数式抽在这里，渲染层的 hook 只负责把结果 set 回 store。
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
   * 反向同步有两种触发：
   * - 关闭目标根大纲（组锚）：即使 mode 是 self，整组也会关闭，导师页签应关闭；
   * - 文档区「全部关闭」：只关闭那些在其它活动组也没有文档的目标。
   * 阶段大纲不算组锚，关闭它不能误删整个目标导师。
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
   * 落点只在「栏上看得见」的页签里挑，判据与页签栏同一套（见 groups/goals 的 visibleTabs）：
   * 页签实体全住在格子里、栏上只画「公共 + 当前目标」，物理顺序里因此躺着别的目标
   * 藏起来的页签——照物理顺序落，会落到一枚栏上没有的页签上。
   *
   * 归属表必须先按同一套 `reconcileOwners` 补全：渲染层拿到的是补全后的表，
   * 落点若读存档里的原表，没登记的页签在这里会被当成「看得见」，在栏上却按
   * `refOwner` 归到别的目标藏起来——「关掉当前页签，正文却换成另一组里早已
   * 关掉的那一份」正是这条口径差出来的。
   */
  const owners = reconcileOwners(s.docArea.tabOwners, beforeTabs, (nid) => goalOfNodeInStore(s, nid), s.activeGoalId)
  /*
   * 落点还要排除**结构页（outline）**：它已经不再画在页签栏上（见 settle 的说明），
   * 落到它上面等于落到一枚「看不见的页签」，而 settle 兜底修 active 时会挑「组里第一枚
   * agentTeam」——那一枚可能是**别目标**的，眼前当场换成别人的会话（用户 2026-12-02
   * 二次报障的一部分）。看不见的东西不该成为落点。
   */
  const docArea0 = closeIn(s.docArea, group, id, mode, closingIds, (tab) => isVisibleCloseTarget(s, owners, tab))
  /*
   * 组锚关闭（见 groups/tabs 的 unloadAnchoredGroups）：这一批里被关掉的若是
   * **目标根节点的大纲**（组锚），该目标名下还开着的页签一并关闭，不保留缓存。
   * 被关掉的若是**阶段大纲**（某个子节点的大纲入口），这里什么都不做——
   * 它只是一枚普通页签。「从别处打开文档 → 关掉另一枚大纲 → 那份文档被弹走」
   * 正是旧判据（凡是 outline 都算锚）的事故现场。目标已经不在了（连树一起删的）
   * 也不处理：那组页签本来就该陪葬。
   */
  const docArea1 = unloadAnchoredGroups(docArea0, beforeTabs, (nid) => goalOfNodeInStore(s, nid), (gid) => rootNodeOfGoal(s, gid))
  /*
   * 归属表跟着页签一起收：页签关掉了，它在这一格（以及任何一格）的条目都不该留着。
   * 不主动收也不会出错（reconcileOwners 会在下次读盘时扫掉），但那样 state.json 里
   * 会攒下一串指向空处的 id，切到那个目标时才发现——不如关的这一下就顺手清掉。
   * （随组锚一并关掉的页签由 unloadAnchoredGroups 处理，不在这里。）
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
   * 落点跟随：
   * 1. 若当前目标本身被关闭了（组锚被卸载或名下所有页签均已退出活动区）：
   *    - 若落点落在其它存活目标上，节点与会话切换到该存活目标；
   *    - 若落点不属于任何目标但仍有其它存活目标，回退到其它存活目标的根节点；
   *    - 若已无任何存活目标，主动清空 activeGoalId 与 activeNodeId，避免 Topbar / 资源管理器残留已关闭的目标高亮。
   * 2. 当前目标未被关闭：保持原先门禁，只跟当前目标自己的页签走，不误跳别处。
   */
  const isCurrentGoalClosed = Boolean(
    s.activeGoalId && (!remainingGoals.has(s.activeGoalId) || goalsClosed.includes(s.activeGoalId)),
  )
  let base: LearnStore = s
  let nextDocArea = docArea
  if (isCurrentGoalClosed) {
    // tab组从tab栏卸载时，不要让tab组列表中其他的列表顶上，而是留下一个空白（只剩新页签）的tab栏
    // 且清除 activeGoalId 与 activeNodeId，确保资源管理器与 Topbar 不残留选中状态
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
     * 落点若是**别目标的智能体页签**（agentTeam / mind），目标必须跟着切过去。
     *
     * 智能体页里的会话是**按页签绑定的目标**分桶的（AgentTeamPage → AgentSlot 的
     * tabGoalId），而资源管理器、顶栏、页签栏读的是 `store.activeGoalId`。
     * 落点停在别目标的智能体页上却不换目标，这两端当场分叉——用户看到的就是
     * 「关掉文档回到智能体页，聊的是 a 的会话，资源管理器上亮的却是 b」：
     * 同一次落点写下了两套「当前目标」。
     *
     * 落点既然是眼前这一屏，它就是当前目标，这里把 activeGoalId 同步过去。
     * 只认智能体类页签：别的目标的**节点类**页签不跟（既有口径，见 groups/goals
     * 的 servesGoal）——跟着走会把整栏页签换成另一套，像是「全组被关掉」。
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

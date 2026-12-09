/*
 * useDocSaveFlow 的纯辅助层：磁盘路径、页签归属、冲突表这类不依赖 React 状态的计算。
 * 抽出来是为了让保存/关闭流程本身留在 hook 里，同时别把一个文件堆过体积红线。
 */

import type { Dispatch, SetStateAction } from 'react'
import type { LearnStore, LearnTab, TabRef } from '../../../learn/types'
import { tabNodeId } from '../../../learn/tabs'
import { nodeById } from '../../../learn/v4/view'
import { isTabVisibleForGoal } from '../../../learn/groups'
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

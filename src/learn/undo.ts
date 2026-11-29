/**
 * 删除撤回（V4 快照版）：**一种数据快照**，不再有 12 种 `UndoCapture` 变体。
 *
 * 快照由 `learn/v4/undo` 的 `captureDeleteUndo` 生成——只装「被删的那一个节点 +
 * 它的边 + 它的坐标 + 目标根锚点」；子节点不连坐（删除后它们只是游离），所以
 * 不需要整棵子树。这也意味着撤回只是把节点与边接回切片，再经 bridge 落回
 * LearnStore（笔记/超级文档/试卷/视频/项目/文件各自的池子由 bridge 映射还原）。
 *
 * 两种例外仍在外层：
 * - `store`：删**整个目标**（`deleteGoal`）会级联清掉所有下级、会话与两本账，
 *   单个节点快照装不下，只能留删除前整份 store；
 * - `local`：只是从「本地文件」列表里移除一条，磁盘不动。
 */

import type { LearnStore } from './types'
import { t } from '../i18n'
import { applyGraph, graphOf } from './v4/storeGraph'
import type { DeleteUndoSnapshot } from './v4/types'
import { applyDeleteUndo, captureDeleteUndo } from './v4/undo'
import { getChildren, getNode } from './v4/selectors'

export type ExplorerUndo =
  | { kind: 'node'; label: string; snapshot: DeleteUndoSnapshot; activeNodeId?: string | null }
  | { kind: 'store'; label: string; before: LearnStore }
  | { kind: 'local'; label: string; file: LearnStore['localFiles'][number] }

/** 单个节点（含附身大纲、游离笔记/超级文档/试卷/视频/项目/文件）的删除备货 */
export function captureNodeDelete(store: LearnStore, nodeId: string): ExplorerUndo | null {
  // 目标级删除：整份 store 才是完整上下文（级联范围远超一个节点）
  // 节点优先：同一个 id 既是节点又是目标时，这次删的是节点（与 deleteNodeInStore 同口径），
  // 不能把撤回项捕获成整门目标——否则 Ctrl+Z 会把另一门课也回滚进来。
  if (!store.nodes[nodeId] && store.goals.some((g) => g.id === nodeId)) {
    const goal = store.goals.find((g) => g.id === nodeId)!
    return { kind: 'store', label: t('删除目标「{0}」', goal.title || goal.question || t('未命名目标')), before: store }
  }
  const slice = graphOf(store)
  const node = slice.nodes[nodeId]
  if (!node) return null
  const snapshot = captureDeleteUndo(slice, nodeId)
  return { kind: 'node', label: node.title, snapshot, activeNodeId: store.activeNodeId ?? null }
}

export function captureCanvasDelete(store: LearnStore, uuid: string): ExplorerUndo | null {
  return captureNodeDelete(store, uuid)
}

/** 按「宿主文档 + 笔记名」定位投影里的那份笔记，再走统一的节点快照 */
export function captureNoteDelete(store: LearnStore, nodeId: string, name: string): ExplorerUndo | null {
  const host = getNode(store, nodeId)
  const note = host ? getChildren(store, nodeId, 'note').find((x) => x.title === name) : undefined
  return note ? captureNodeDelete(store, note.id) : null
}

export function captureSuperDelete(store: LearnStore, nodeId: string, name: string): ExplorerUndo | null {
  const host = getNode(store, nodeId)
  const sup = host ? getChildren(store, nodeId, 'superdoc').find((x) => x.title === name) : undefined
  return sup ? captureNodeDelete(store, sup.id) : null
}

export function captureExamDelete(store: LearnStore, examId: string): ExplorerUndo | null {
  return captureNodeDelete(store, examId)
}

/** 从本地文件列表移除一条前备货（磁盘上的文件不动，撤回只是把它接回列表） */
export function captureLocalRemove(store: LearnStore, path: string): ExplorerUndo | null {
  const file = store.localFiles.find((f) => f.path === path)
  return file ? { kind: 'local', label: t('移除本地文件「{0}」', file.name), file: { ...file } } : null
}

/* ---------- 恢复（Ctrl+Z 时调用） ---------- */

/** 撤回一次删除；东西已经不在（节点被连根删过、store 换过用户等）时返回 ok:false 与一句话 */
export function applyUndo(store: LearnStore, entry: ExplorerUndo): { store: LearnStore; ok: boolean; message: string } {
  if (entry.kind === 'local') {
    if (store.localFiles.some((f) => f.path === entry.file.path)) {
      return { store, ok: false, message: t('撤回失败：这条文件已经在列表里了') }
    }
    return { store: { ...store, localFiles: [...store.localFiles, entry.file] }, ok: true, message: t('已撤回：{0}', entry.label) }
  }

  if (entry.kind === 'store') {
    return { store: entry.before, ok: true, message: t('已撤回：{0}', entry.label) }
  }

  const slice = graphOf(store)
  // 重复撤回：节点与边都还在 = 这一笔已经撤过了，明确拒绝而不是静默重复
  const nodesPresent = entry.snapshot.nodes.every((n) => !!slice.nodes[n.id])
  const edgesPresent = entry.snapshot.edges.every((e) => slice.edges.some((x) => x.from === e.from && x.to === e.to && (x.slot ?? '') === (e.slot ?? '')))
  if (nodesPresent && edgesPresent) {
    return { store, ok: false, message: t('撤回失败：这条数据已经存在（可能重复撤回）') }
  }
  const next = applyDeleteUndo(slice, entry.snapshot)
  const restored = applyGraph(store, next)
  // 焦点回退：撤回节点后光标回到它（V3 字段仍在，Phase 3B 再随 store 一起迁）
  const focus = getNode(restored, entry.activeNodeId)?.id === entry.activeNodeId ? entry.activeNodeId : restored.activeNodeId
  return {
    store: { ...restored, activeNodeId: focus ?? restored.activeNodeId },
    ok: true,
    message: t('已撤回：{0}', entry.label || t('删除内容')),
  }
}

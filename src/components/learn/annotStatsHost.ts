/**
 * 「注解统计」的数据接线：按钮长在文档页本来就有的左侧工具条（DocFloat）里，
 * 但标注本身与「定位 / 删除」只有 NodeNote 拿得到（它握着正文 DOM 与回调）。
 *
 * 照 note/useAnnotationLayer 的 `setNoteOpener` 那条惯例：模块级注册、订阅取值，
 * 免得为一个入口把 props 从 GroupBody 一路穿过 DocFloat 再穿回来
 * （LearnWorkspace / GroupBody 都是体积台账盯着的大文件，不欢迎新的穿线）。
 *
 * `undefined`＝这一格没有学习节点（本地文件等）：DocFloat 据此不画那枚按钮。
 */
import { useSyncExternalStore } from 'react'
import type { Annotation } from '../../learn/types'

export interface AnnotHost {
  annotations: Annotation[]
  onLocate: (a: Annotation) => void
  onEdit: (a: Annotation) => void
  onDelete: (a: Annotation) => void
}

let host: AnnotHost | undefined
const subs = new Set<() => void>()

export function setAnnotHost(next: AnnotHost | undefined): void {
  if (next === host) return
  host = next
  for (const fn of subs) fn()
}

function subscribe(fn: () => void): () => void {
  subs.add(fn)
  return () => {
    subs.delete(fn)
  }
}

export function useAnnotHost(): AnnotHost | undefined {
  return useSyncExternalStore(subscribe, () => host, () => host)
}

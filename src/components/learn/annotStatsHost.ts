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

/**
 * 两条标注在「统计列表」眼里是不是同一条。
 *
 * 注解每次从知识库回填都会造新对象、新数组（见 knowledgeAnnotations），
 * 而 NodeNote 又会随正文滚动频繁重渲染；若这里只比对象身份，setAnnotHost
 * 每轮都认为变了，DocFloat 的 useSyncExternalStore 就被同步反复唤醒，
 * 最终触发 Maximum update depth exceeded。统计列表只读这几个字段，比它们即可。
 */
function sameAnnotation(a: Annotation, b: Annotation): boolean {
  return (
    a === b ||
    (a.id === b.id &&
      a.term === b.term &&
      a.body === b.body &&
      a.kind === b.kind &&
      a.occurrence === b.occurrence &&
      a.pageNum === b.pageNum)
  )
}

function sameAnnotations(a: readonly Annotation[], b: readonly Annotation[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (!sameAnnotation(a[i], b[i])) return false
  return true
}

export function setAnnotHost(next: AnnotHost | undefined): void {
  if (next === host) return
  /*
   * 标注内容没变，只换了数组 / 回调身份：**保留旧 host 对象**，不通知订阅者。
   *
   * 这里不能再写 `host = next`：useSyncExternalStore 会在每次渲染时比对快照，
   * 静默换对象会让 DocFloat 认为快照变了、再排一轮；NodeNote 又随父级重渲染
   * 注册新 host，两者一咬合就是 Maximum update depth。
   * 回调本身都走 NodeNote 的 ref（onWarnRef / editAnnotationRef /
   * onDeleteAnnotationRef），旧闭包仍然指得到最新函数，保留旧 host 不会变旧。
   */
  if (host && next && sameAnnotations(host.annotations, next.annotations)) return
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

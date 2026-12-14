/**
 * 「注解统计」的数据接线：按钮长在文档页本来就有的左侧工具条（DocFloat）里，
 * 标注本身与「定位 / 修改 / 删除」由各个正文载体（节点文档、本地文件浏览页）提供。
 *
 * 照 note/useAnnotationLayer 的 `setNoteOpener` 那条惯例：模块级注册、订阅取值，
 * 免得为一个入口把 props 从 GroupBody 一路穿过 DocFloat 再穿回来。
 *
 * 为什么按 scope（页签 id）分槽：一格里的 DocFloat 只该看见**这一枚页签**的标注。
 * 早先只有一个全局槽，两格分别开着节点文档与本地文件时，后挂载的那份会把前一份
 * 顶掉——用户看到的就是「本地文件明明有标记，统计却是 0 条」。
 *
 * `undefined`＝这一格没有能统计标注的载体：DocFloat 据此不画那枚按钮。
 */
import { useSyncExternalStore } from 'react'
import type { Annotation } from '../../learn/types'

export interface AnnotHost {
  annotations: Annotation[]
  onLocate: (a: Annotation) => void
  onEdit: (a: Annotation) => void
  onDelete: (a: Annotation) => void
}

const DEFAULT_SCOPE = ''
const hosts = new Map<string, AnnotHost>()
const subs = new Set<() => void>()

/**
 * 两条标注在「统计列表」眼里是不是同一条。
 *
 * 注解每次从知识库回填都会造新对象、新数组（见 knowledgeAnnotations），
 * 而正文组件又会随滚动频繁重渲染；若这里只比对象身份，setAnnotHost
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

function scopeKey(scope?: string): string {
  return scope ?? DEFAULT_SCOPE
}

export function setAnnotHost(next: AnnotHost | undefined): void
export function setAnnotHost(scope: string | undefined, next: AnnotHost | undefined): void
export function setAnnotHost(
  scopeOrHost: string | AnnotHost | undefined,
  maybeHost?: AnnotHost,
): void {
  // 老调用（一个参数）落到默认槽；带 scope 的调用必须显式传两个参数
  const scoped = arguments.length >= 2
  const key = scoped ? scopeKey(scopeOrHost as string | undefined) : DEFAULT_SCOPE
  const next = scoped ? maybeHost : (scopeOrHost as AnnotHost | undefined)
  const current = hosts.get(key)
  if (current === next) return
  /*
   * 标注内容没变，只换了数组 / 回调身份：**保留旧 host 对象**，不通知订阅者。
   * 回调本身都走各页的 ref，旧闭包仍然指得到最新函数，保留旧 host 不会变旧。
   */
  if (current && next && sameAnnotations(current.annotations, next.annotations)) return
  if (next) hosts.set(key, next)
  else hosts.delete(key)
  for (const fn of subs) fn()
}

function subscribe(fn: () => void): () => void {
  subs.add(fn)
  return () => {
    subs.delete(fn)
  }
}

export function useAnnotHost(scope?: string): AnnotHost | undefined {
  const key = scopeKey(scope)
  return useSyncExternalStore(
    subscribe,
    () => hosts.get(key),
    () => hosts.get(key),
  )
}

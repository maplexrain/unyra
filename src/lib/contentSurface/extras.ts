/**
 * 内容渲染显示层的**额外信息挂载**：渲染完了以后，把标记 / 了解 / 注解套上去。
 *
 * 这一层只加「壳」（包裹 span、样式类、悬浮回声），正文一个字都不改：
 * - `mountExtras` 在整篇 DOM 到位后套一遍（卸载时还原，见 hydrateAnnotations 的清理函数）；
 * - `patchExtras` 在标注增删时只补差分，不重建正文；
 * - `bindSurface` 在两者之后绑源文区间——注解的包裹 span 也在这次绑定里拿到索引。
 *
 * 顺序是固定的：渲染 → 挂额外信息 → 绑区间。先绑再挂的话，新插进来的包裹 span
 * 就是没有区间的一层壳，点它选出来的字会定位不到源文。
 */
import type { Annotation } from '../../learn/types'
import { hydrateAnnotations, syncAnnotations, type AnnotationActions } from '../annotation'
import { bindTextRanges, type SurfaceKind } from './bind'

export function mountExtras(
  root: HTMLElement,
  annotations: Annotation[],
  actions: AnnotationActions | undefined,
  source?: string,
): () => void {
  return hydrateAnnotations(root, annotations, actions, source)
}

export function patchExtras(
  root: HTMLElement,
  prev: Annotation[],
  next: Annotation[],
  source?: string,
): void {
  syncAnnotations(root, prev, next, source)
}

/** 渲染结果对齐源文：每个元素写 `data-src-start/end`，并记下文字节点的索引 */
export function bindSurface(root: HTMLElement, source: string, kind: SurfaceKind = 'doc'): void {
  bindTextRanges(root, source, kind)
}

/**
 * 渲染作用域（子域）的纯派生工具。
 *
 * 子域不是模型层实体：它不写 store、不建入口节点、不持久化 domain id。
 * 一个子域就是「以某个被合并节点为根的一整棵后代子树」；进入 / 退出只是
 * 画布这一侧的视图栈变化。这里只负责算子树成员，不碰 React。
 */

import { childrenOf } from '../../../../learn/v4/graph'
import type { V4GraphSlice } from '../../../../learn/v4/types'

/** 以 rootId 为根的整棵子树（含根）。环上已经访问过的节点不会重复进入。 */
export function subtreeIds(slice: V4GraphSlice, rootId: string): Set<string> {
  const out = new Set<string>()
  if (!slice.nodes[rootId]) return out
  const stack = [rootId]
  while (stack.length) {
    const id = stack.pop()!
    if (out.has(id)) continue
    out.add(id)
    for (const child of childrenOf(slice, id)) {
      if (!out.has(child)) stack.push(child)
    }
  }
  return out
}

/** 后代节点（不含根），顺序按 DFS 出边顺序；根不存在时为空。 */
export function descendantIds(slice: V4GraphSlice, rootId: string): string[] {
  if (!slice.nodes[rootId]) return []
  const seen = new Set<string>([rootId])
  const out: string[] = []
  const stack = childrenOf(slice, rootId).slice().reverse()
  while (stack.length) {
    const id = stack.pop()!
    if (seen.has(id)) continue
    seen.add(id)
    out.push(id)
    const children = childrenOf(slice, id)
    for (let i = children.length - 1; i >= 0; i--) {
      const child = children[i]
      if (!seen.has(child)) stack.push(child)
    }
  }
  return out
}

/** 子域的节点数（不含 owner 自己）。0 = 这个节点没有子域可进。 */
export function descendantCount(slice: V4GraphSlice, rootId: string): number {
  return descendantIds(slice, rootId).length
}

/**
 * 空切片常量：新建一张图、测试与 hydrate 的起点。
 */

import type { V4GraphSlice } from './types'

export function emptySlice(): V4GraphSlice {
  return {
    goals: [],
    nodes: {},
    edges: [],
    positions: {},
    tmp: {},
    drafts: {},
    docScroll: {},
    favorites: [],
    knowledge: {},
  }
}

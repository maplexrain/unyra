/**
 * Empty slice constants: the starting point for creating a new graph, tests, and
 * hydration.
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

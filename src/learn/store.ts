/**
 * Public entry (barrel) for learn data persistence: implementation is split by
 * responsibility under learn/store/; this file only re-exports the original exports
 * verbatim, so callers' imports need no change.
 *
 * - store/normalize/  Deserialization: disk or imported file -> LearnStore
 * - store/empty.ts   Shape of an empty store
 * - store/factories  Create new goals / sessions, merge imports
 * - store/persist.ts Load / save / flush (module-level cache lives only here)
 * - store/session.ts Current user (both persist and assets read it; kept separate to
 *   avoid a cycle)
 * - store/assets.ts  Resource relocation and resource paths
 */

export { emptyLearnStore } from './store/empty'
export { makeConversation, makeGoal, mergeLearnStore } from './store/factories'
export { normalizeLearnStore } from './store/normalize'
export {
  flushLearnStore,
  hydrateLearnStore,
  loadLearnStore,
  saveLearnStore,
} from './store/persist'
export { nodeDocRel } from './store/assets'

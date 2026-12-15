/**
 * Memory domain types.
 *
 * Two scopes, never mixed:
 * - `work`: working memory, belongs to one Agent entity and visible only within its current
 *   goal;
 * - `long`: long-term memory, belongs to one Agent entity but visible across all that agent's
 *   goals.
 *
 * No shared memory: memory always hangs on an Agent entity, read / written by the role layer.
 */

export type MemoryType = 'work' | 'long'

/** One memory entry (see learn/memory); its type matches the partition it lives in */
export interface MemoryItem {
  /** Unique identifier: api.memory.update / delete recognize entries by it */
  uuid: string
  /** Keywords: for retrieval and display (one memory can carry several) */
  keys: string[]
  /** Title: one line saying what this memory is */
  title: string
  /** Body (Markdown plain text, for people and the model) */
  content: string
  /** Creation time (ms) */
  createAt: number
  /** Last update time (ms) */
  updateAt: number
  type: MemoryType
}

/** One agent's personal memory: long-term cross-goal + working per goal */
export interface PersonalMemory {
  long: MemoryItem[]
  work: Record<string, MemoryItem[]>
}

/**
 * Memory store: split by Agent id, one per role, internally split into `long` and `work`.
 *
 * `AgentEntity.memory` is the single `PersonalMemory` here; the role-layer memory API only
 * reads / writes this current entity's copy. On persistence, long-term memory goes into
 * state.json, working memory is archived per goal into `docs/{goal}/mind.json`.
 */
export interface MemoryStore {
  personal: Record<string, PersonalMemory>
}

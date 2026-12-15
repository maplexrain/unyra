/**
 * What this file owns: the MemoryOps host implementation for the sandbox type contract's
 * **memory** group (working / long-term memory, see learn/memory).
 * It was split out of src/agent/sandbox/types.ts by API capability group. Shapes are
 * unchanged and everything is re-exported verbatim through the src/agent/sandbox/types.ts
 * facade, so callers keep their import paths.
 */

/* ---------- memory: memory (working / long-term) ---------- */

/**
 * memory.*: memory (see learn/memory).
 *
 * Two kinds: **working** (goal-level, readable only by this goal's conversation; the agent
 * can delete it if it feels like a burden) and **long-term** (cross-goal, deletion requires
 * `{ confirm: true }`). Returns a plain object; failure uses { error } (same convention as
 * res.*).
 */
export interface MemoryOps {
  /** List: type optional filter; working memory returns only the current goal's copy */
  list: (query?: Record<string, unknown>) => unknown
  /** Read one entry in full (uuid); an invisible entry is treated as missing */
  get: (uuid: string) => unknown
  /** Create: { type, title, keys?, content } (type omitted defaults to work) */
  create: (payload: Record<string, unknown>) => unknown
  /** Update: only the given fields change (title / keys / content / type) */
  update: (uuid: string, patch: Record<string, unknown>) => unknown
  /** Delete: long-term memory requires { confirm: true } */
  remove: (uuid: string, opts?: Record<string, unknown>) => unknown
}


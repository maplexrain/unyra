/**
 * What this file owns: the MethodOps host implementation for the sandbox type contract's
 * **method (goal-level persisted function)** group (see learn/methods).
 * It was split out of src/agent/sandbox/types.ts by API capability group. Shapes are
 * unchanged and everything is re-exported verbatim through the src/agent/sandbox/types.ts
 * facade, so callers keep their import paths.
 */

/* ---------- method: goal-level persisted function ---------- */

/**
 * Host implementation of method.* (see learn/methods).
 *
 * Boundary with memory: memory stores "judgments and facts" (text, for people and the model
 * to read); method stores **executable function source** — its reason to exist is to be called
 * (in the agent's orchestration, and via api.method.call from the super-document's buttons).
 * name is the identity; create overwrites by same name.
 */
export interface MethodOps {
  /** List: name, size, update time (no code itself) */
  list: () => unknown
  /** Create / overwrite; validation (including syntax compilation) failure returns { error } */
  create: (input: { name?: unknown; code?: unknown }) => unknown
  /** Delete one by name */
  remove: (name: string) => unknown
  /** Fetch one source by name; null when absent */
  find: (name: string) => { name: string; code: string } | null
}


/**
 * What this file owns: the WorkflowOps host implementation for the sandbox type contract's
 * **wf (workflow registry)** group (the registry for three-level task templates, see
 * learn/workflows).
 * It was split out of src/agent/sandbox/types.ts by API capability group. Shapes are
 * unchanged and everything is re-exported verbatim through the src/agent/sandbox/types.ts
 * facade, so callers keep their import paths.
 */

/* ---------- wf: workflow registry ---------- */

/**
 * Host implementation of wf.* (see learn/workflows): the registry for three-level task
 * templates (built-in / global / goal-level).
 *
 * Boundary with method: method stores **executable code** (run in the sandbox on the spot);
 * wf stores **instruction text** — it enters context whole as a user message only when
 * triggered, not into the system prompt. Besides view, register, and delete, there is also
 * invoke: let the tutor hand the work off to a workflow itself (see the invoke note).
 */
export interface WorkflowOps {
  /** All workflows (built-in + global + current goal), with id, name, level, and instruction size */
  list: (opts?: unknown) => unknown
  /** Fetch the full details and instructions of one workflow */
  get?: (ref: string) => unknown
  /** Register one (global or goal level; same name overwrites); validation failure returns { error } */
  create: (input: unknown) => unknown
  /** Delete one by id or name; built-in ones cannot be deleted */
  remove: (ref: string) => unknown
  invoke: (ref: string, opts: Record<string, unknown>) => unknown
}


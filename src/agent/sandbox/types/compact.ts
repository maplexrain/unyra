/**
 * What this file owns: the CompactOps host implementation for the sandbox type contract's
 * **compact (context compaction)** group (compress the conversation into a handoff summary,
 * see learn/compact).
 * It was split out of src/agent/sandbox/types.ts by API capability group. Shapes are unchanged
 * and everything is re-exported verbatim through the src/agent/sandbox/types.ts facade, so
 * callers keep their import paths.
 */

/**
 * compact: compress this conversation into one **handoff summary** (see learn/compact).
 *
 * The summary does **not take effect immediately**: it is written into the session first, and
 * only after this round's loop ends does the host mark old messages inactive (pulling context
 * out from under a running loop is not allowed — see the finally in useAgent). The receipt
 * states this, so the model does not assume "it has been cleared" and call again.
 */
export interface CompactOps {
  /** { summary, tasks? } → the summary is formed and written to the session (applied after this round ends) */
  write: (input: Record<string, unknown>) => unknown
}


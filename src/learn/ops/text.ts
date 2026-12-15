/**
 * Plain-text helpers: read cap and model-facing truncation.
 *
 * Split out of learn/agentOps (see docs/refactor-plan.md 3.5): they read data only and
 * are not tied to any particular api group; placing them together means using clipText
 * no longer requires importing the whole host implementation.
 */

/** How many characters res.read returns at once: dumping the whole document only pushes context out */
export const READ_LIMIT = 12_000

/** Truncate the description when entering a message: it orients the model, the whole piece is not needed */
export function clipText(text: string, limit: number): string {
  const t = text.trim()
  return t.length > limit ? t.slice(0, limit) + '…' : t
}

/**
 * [Node context no longer exists] (architecture decision of 2026-10-23):
 *
 * The former currentNodeBlock stitched 'current learning goal / goal plan / current
 * node / write target' into the user message every turn — it changed with node and
 * progress each turn, was neither a fixed prompt nor the current instruction, and buried
 * the first instruction of a new conversation underneath. This block is removed
 * wholesale: goal / node / plan state is looked up by the agent itself (api.node.list /
 * the node object's content), and the sandbox 'current node' semantics (a write landing
 * with path omitted) are covered by the host's scope resolution; the model can still
 * write to the right place without this context. clipText stays here for other uses.
 */

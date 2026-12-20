/**
 * What this file owns: the DeliveryOps host implementation for the sandbox type contract's
 * **delivery (ledger)** group — record what this round delivered onto this round's message (see
 * agent/delivery).
 * It was split out of src/agent/sandbox/types.ts by API capability group. Shapes are unchanged
 * and everything is re-exported verbatim through the src/agent/sandbox/types.ts facade, so
 * callers keep their import paths.
 */

/* ---------- delivery: this round's ledger ---------- */

/**
 * Host implementation of api.delivery.submit: record "what this round delivered" onto this
 * round's message.
 *
 * Why not let the model restate it in the body: prose wording differs every time, the UI cannot
 * display it uniformly, and it cannot be kept (see the note in agent/delivery). Here only
 * structured data is accepted; the host dedupes and merges by path / URL.
 */
export interface DeliveryOps {
  /** { files?: [{ path, title?, action?, note? }], sources?: [{ title, url }] } → { ok, files, sources, error? } */
  submit: (input: Record<string, unknown>) => unknown
}


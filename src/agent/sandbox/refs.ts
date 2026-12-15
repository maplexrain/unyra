/**
 * What this file owns: the sandbox's "references and value extraction" — NodeRef / DocRef
 * parsed from a path, plus small helpers that shape whatever argument the model gives into a
 * fixed form (asRecord / asText / asIndex…). The plain-text doc-jump rules (needleForDoc /
 * plainLineOf in lib/docDom) are relayed out through here too, so older callers (where they
 * take these from agent/tools) are unaffected.
 */
/**
 * Document type (matches DocKind in learn/types; only the type goes here, to keep the agent
 * layer from depending on learn's implementation).
 *
 * It lives on this side rather than ./types: DocRef uses it, while ResolvedNodeRef /
 * ResolvedDocRef in types come from here — putting the definition on either side makes the two
 * files reference each other into a cycle.
 */
export type SandboxDocKind = 'teaching' | 'note'

/** Node parsed from a path */
export interface NodeRef {
  id: string
  title: string
  /** Human-readable path (e.g. 'limits/squeeze theorem'), returned to the model to confirm which one it touched */
  label: string
}

/** Document parsed from a path */
export interface DocRef extends NodeRef {
  kind: SandboxDocKind
  /**
   * Which note to use (only when kind is 'note'). Omitted = this node's first note; when there
   * is none, the writer creates one under this name (see writeDocText in learn/agentOps).
   */
  note?: string
  /** Document's full path (e.g. 'limits/squeeze theorem/note/error book') */
  docLabel: string
}

export type ResolvedNodeRef = { ok: true; ref: NodeRef } | { ok: false; message: string }
export type ResolvedDocRef = { ok: true; ref: DocRef } | { ok: false; message: string }

/* ---------- helpers for arguments and return values ---------- */

export const asRecord = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {}

export const asText = (v: unknown): string => (typeof v === 'string' ? v : '')
/**
 * "Optional path" argument: the model often writes a missing argument as null / '' /
 * 'undefined', all treated as "not given" — otherwise parsing gets an empty path and reports
 * a baffling "node not found".
 */
export const asOptionalPath = (v: unknown): string | undefined => {
  const s = asText(v).trim()
  return s && s !== 'undefined' && s !== 'null' ? s : undefined
}

/**
 * exam.create input: an object is accepted as-is; when an array (or a piece of text) is given
 * directly, it is understood as questions — the model often passes questions straight as the
 * argument, and asRecord would quietly turn the array into {}, reporting the misleading "no
 * questions".
 */
export function asExamPayload(v: unknown): Record<string, unknown> {
  if (Array.isArray(v)) return { questions: v }
  const rec = asRecord(v)
  if (Object.keys(rec).length) return rec
  if (typeof v === 'string' && v.trim()) return { questions: v }
  return rec
}

/** Coerce undefined / NaN / negative / decimal into an optional integer */
export function asIndex(v: unknown): number | undefined {
  if (v === undefined || v === null || v === '') return undefined
  const n = Math.floor(Number(v))
  return Number.isFinite(n) && n >= 0 ? n : undefined
}

/**
 * Used for ui.point line-number location: fold **one line of the Markdown source** into plain
 * text findable in the rendered text.
 *
 * The render result has no syntax characters — "## heading" renders as "heading",
 * "**emphasis**" renders as "emphasis", "[text](unyra:learn "…")" renders as "text".
 * Searching the raw source line in the rendered text mostly finds nothing except plain prose
 * lines (agent-tested {line:30} all located:false for exactly this reason). Links keep their
 * text, other syntax markers are stripped; a pure formula line renders as KaTeX (the locating
 * scan skips it), so such lines can only fall back to ratio scroll.
 */
/* plainLineOf / needleForDoc live in lib/docDom: they are the "source ↔ render result" plain-text rules, and the node jump syntax (unyra:nodes/…#L12) and ui.point use the same set. Re-exported here so older callers are unaffected. */
export { needleForDoc, plainLineOf } from '../../lib/docDom'
export type { DocJumpTarget } from '../../lib/docDom'
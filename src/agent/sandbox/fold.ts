/**
 * Fold node objects in receipts: a node object (the __node facade) has a Promise-returning
 * getter for content and methods that are functions — structured cloning breaks (real
 * sandbox), and even safeJson turns it into {} (in-process). On encountering one in a return
 * value, fold it into a **plain data snapshot** (uuid/kind/title/relations): the receipt is
 * still readable, and if the model needs the node again it calls get by uuid.
 *
 * The two runtimes are each self-contained: the real sandbox copy is in sandboxRuntime.js (a
 * structure guard in tests/sandboxRuntimeFacade.test.ts pins that both exist); this file serves
 * in-process direct calls.
 */
/**
 * Fold threshold for nested strings.
 *
 * This number is not a "context limit", only a stop-loss line for "a single field too large
 * to paste back verbatim":
 * - too small breaks up 2~5k schemas / document body, forcing the model to repeatedly shard
 *   (a real case folded at 2400 characters);
 * - too large, several big fields in one object can still push the whole receipt to 32k, with
 *   clip as the backstop.
 * 6000 is chosen: common schemas (~4.7k) and short handouts (~5.5k) read in one pass; anything
 * larger explicitly prompts sharding.
 */
const MAX_NESTED_STRING_CHARS = 6000

/** Leading / trailing length kept when folding: enough for the model to judge what the content is, without pasting the whole segment back into context */
const FOLD_HEAD_CHARS = 300
const FOLD_TAIL_CHARS = 100

export function foldNodes(v: unknown, seen: Set<unknown> = new Set(), isRoot: boolean = true): unknown {
  if (!v || typeof v !== 'object') {
    if (typeof v === 'string' && !isRoot && v.length > MAX_NESTED_STRING_CHARS && !v.startsWith('data:image/')) {
      const tailStart = v.length - FOLD_TAIL_CHARS
      return (
        v.slice(0, FOLD_HEAD_CHARS) +
        `\n... [folded: field content ${v.length} chars total; kept first ${FOLD_HEAD_CHARS} / last ${FOLD_TAIL_CHARS}, not persisted. Fold threshold: ${MAX_NESTED_STRING_CHARS} chars per nested string; totalChars=${v.length}; shownRanges=[0-${FOLD_HEAD_CHARS},${tailStart}-${v.length}]; nextOffset=${MAX_NESTED_STRING_CHARS} — call api.files.read(path, { offset }) in ${MAX_NESTED_STRING_CHARS}-char chunks, or narrow the query for full text] ...\n` +
        v.slice(-FOLD_TAIL_CHARS)
      )
    }
    return v
  }
  // The __node check goes before seen: a folded node object returns right there (terminal point), does not enter the path, and should not block a later reappearance
  if ((v as { __node?: unknown }).__node === true) {
    const n = v as { uuid?: unknown; kind?: unknown; title?: unknown; relations?: unknown }
    return { __node: true, uuid: n.uuid, kind: n.kind, title: n.title, relations: n.relations }
  }
  if (seen.has(v)) return '[circular reference]'
  seen.add(v)
  // seen records the "current path", not "everything ever seen": the same object appearing twice is a duplicate, not a cycle
  if (Array.isArray(v)) {
    const out = v.map((x) => foldNodes(x, seen, false))
    seen.delete(v)
    return out
  }
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(v as Record<string, unknown>)) {
    out[k] = foldNodes((v as Record<string, unknown>)[k], seen, false)
  }
  seen.delete(v)
  return out
}

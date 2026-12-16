/**
 * Legacy data migration: in early persisted docs, node jumps were written as
 * `moji:doc/#<nodeid>/teaching` or `moji:node/<nodeid>`. The new protocol only accepts
 * `unyra:nodes/<nodeid>` (see lib/nodeLink), and click parsing no longer supports the old form —
 * here the old links are rewritten in one pass **at read time**.
 *
 * Only text is changed; this does not participate in click parsing: the old syntax still cannot
 * open, so new docs keep growing in the old format is prevented. Only one-to-one mappable semantics
 * are migrated (teaching doc → node); `moji:doc/#<id>/note` refers to 'a note under some node',
 * which the new protocol has no equivalent node id for, so it is not guessed here.
 */
import type { LearnStore } from '../../learn/types'
import type { NodeRecord } from '../../learn/v4/types'

/** Legacy node links: `moji:node/<id>` / `unyra:node/<id>`; legacy teaching-doc links: `moji:doc/#<id>/teaching` */
const LEGACY_LINK =
  /(?:moji|unyra):node\/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})|(?:moji|unyra):doc\/(?:#)?([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})(?:\/teaching)?(?![0-9A-Za-z/])/g

/** Rewrite legacy node links in a passage to `unyra:nodes/<nodeid>`; returns the passage as-is when there are none */
export function migrateLegacyNodeLinksText(text: string): string {
  return text.replace(LEGACY_LINK, (_whole, nodeId: string | undefined, docId: string | undefined) =>
    `unyra:nodes/${nodeId ?? docId}`,
  )
}

/**
 * Walk strings in node data. Only branches that actually changed are cloned; untouched nodes keep
 * their original reference. Generic recursion rather than per-field checks: teaching docs, notes,
 * outline guides, and super-doc body can all carry old links; missing one leaves a still-broken
 * link in the UI.
 */
function rewriteStrings(value: unknown): unknown {
  if (typeof value === 'string') return migrateLegacyNodeLinksText(value)
  if (Array.isArray(value)) {
    let out: unknown[] | null = null
    value.forEach((item, i) => {
      const next = rewriteStrings(item)
      if (next === item) return
      if (!out) out = [...value]
      out[i] = next
    })
    return out ?? value
  }
  if (value && typeof value === 'object') {
    let out: Record<string, unknown> | null = null
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      const next = rewriteStrings(item)
      if (next === item) continue
      if (!out) out = { ...(value as Record<string, unknown>) }
      out[key] = next
    }
    return out ?? value
  }
  return value
}

/** Migrate legacy node links across the whole store after read; returns the original store when there are none */
export function migrateLegacyNodeLinksInStore(store: LearnStore): LearnStore {
  let nodes: LearnStore['nodes'] | null = null
  for (const [id, node] of Object.entries(store.nodes)) {
    const data = rewriteStrings(node.data)
    if (data === node.data) continue
    if (!nodes) nodes = { ...store.nodes }
    nodes[id] = { ...node, data } as NodeRecord
  }
  return nodes ? { ...store, nodes } : store
}

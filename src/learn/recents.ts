import type { KnowledgeNode, LearnStore, MasteryStatus } from './types'
import { nodeById, nodesOf } from './v4/view'

/**
 * "Recently opened": merge **cross-type** recent actions into one list (the area in
 * the left bar uses it).
 *
 * Why a separate area: knowledge nodes and local files each have their own area, and
 * those two answer "what do I have"; "what was I just looking at" is another
 * matter — it may be a node, or a file on disk; the user has no this category in mind,
 * and should not first decide which class it belongs to when looking for something.
 *
 * Data already exists; no second copy stored:
 * - Node: node.lastStudiedAt. Opening the node, its notes, or its superdocs refreshes
 *   it (the only entry is openTab, see touchNode in graph). **Granularity is a day**:
 *   reopening on the same day does not refresh the timestamp (see touchNode in graph —
 *   otherwise every node tap rewrites meta.json), so among nodes opened the same day,
 *   order is "first open this day", not last-open order.
 * - Local file: file.openedAt, refreshed on every open (see addLocalFile in
 *   localfiles).
 *
 * Cap RECENT_LIMIT: this is a "continue where you left off" entry, not a favorites
 * folder.
 */
export const RECENT_LIMIT = 12

export interface RecentOpen {
  /** node = knowledge node (with its notes / superdocs); local = a file dragged in from disk */
  kind: 'node' | 'local'
  /** Node id, or the local file's path */
  id: string
  title: string
  /** Node mastery state: the small dot in the list uses the same writing as the node tree */
  status?: MasteryStatus
  /** "Inside what": the node's direct parent / the file's directory name. Empty string means none (top level / root) */
  hint: string
  /** Full description on hover: the node's whole path / the file's full path */
  tip: string
  at: number
}

/** Sort by recent-open desc, take the first limit entries */
export function recentOpens(store: LearnStore, limit = RECENT_LIMIT): RecentOpen[] {
  /**
   * Two steps: collect "who opened when" first, then fill hint / tip **after
   * truncation**.
   *
   * Why worth separating: these two fields scan the whole graph for every node —
   * parentTitle scans all dependency edges, trail walks pathToRoot (which scans edges at
   * each level). Computing it for every opened node makes the whole list O(nodes ×
   * edges), while this area shows only the first RECENT_LIMIT entries.
   *
   * Why output unchanged: sorting reads at only (the comparator is untouched, sort
   * itself is stable), and hint / tip depend on that one node and the store only,
   * unrelated to its list position or neighbors. So "sort then fill" and "fill then
   * sort" match field by field; only the computation for nodes that never display is
   * saved.
   */
  const pending: Array<{ open: RecentOpen; node: KnowledgeNode | null }> = []
  for (const node of nodesOf(store)) {
    const at = node.lastStudiedAt ?? 0
    // Never-opened ones (the kind created only by the AI) do not enter this list: it answers "what have I been learning recently"
    if (!at) continue
    pending.push({
      node,
      // Leave hint / tip empty first, fill them after the truncation below
      open: {
        kind: 'node',
        id: node.id,
        title: node.title || 'Untitled',
        status: node.status,
        hint: '',
        tip: '',
        at,
      },
    })
  }
  for (const f of store.localFiles ?? []) {
    // For local files these two fields are just path slices, already free; compute them on the spot as usual
    pending.push({
      node: null,
      open: { kind: 'local', id: f.path, title: f.name, hint: dirName(f.path), tip: f.path, at: f.openedAt },
    })
  }
  const top = pending.sort((a, b) => b.open.at - a.open.at).slice(0, limit)
  for (const { open, node } of top) {
    if (!node) continue
    open.hint = parentTitle(store, node)
    open.tip = trail(store, node, open.title)
  }
  return top.map(({ open }) => open)
}

/** Title chain from the top level to this node (including itself): shown to the person on the list row's hover */
function trail(store: LearnStore, node: KnowledgeNode, title: string): string {
  const chain: string[] = []
  const seen = new Set<string>()
  let cur: KnowledgeNode | undefined = node
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id)
    chain.unshift(cur.title)
    const parentId = store.edges.find((e) => e.to === cur!.id)?.from
    cur = parentId ? nodeById(store, parentId) : undefined
  }
  const titles = chain.slice(0, -1)
  return [...titles, title].join(' / ')
}

/** Direct parent's title; root nodes (the learning goal itself) have no parent */
function parentTitle(store: LearnStore, node: KnowledgeNode): string {
  const parent = store.edges
    .filter((e) => e.to === node.id)
    .map((e) => nodeById(store, e.from))
    .find((n): n is KnowledgeNode => !!n)
  return parent?.title ?? ''
}

/** Last directory name in the path (both Windows and POSIX separators recognized) */
function dirName(p: string): string {
  const at = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))
  if (at <= 0) return ''
  const dir = p.slice(0, at)
  return dir.slice(Math.max(dir.lastIndexOf('/'), dir.lastIndexOf('\\')) + 1)
}

import type { KnowledgeNode, LearnStore, DocKind } from './types'
import { isDocKind } from './types'
import { nodeById, normalizeKey, prereqIds } from './v4/view'
import { notesOf, nodesOf } from './v4/view'
import { sanitizeSegment } from './segments'

/**
 * Path addressing: how the agent names "which node's which document" in the sandbox.
 *
 * Why this layer exists: after session context became goal-level, one conversation
 * touches several nodes at once (write a document for the previous node, change this
 * one's description, then create a new node). The old api all implicitly acted on the
 * "current node", which could not express "change that one". So every document /
 * node-pointing api takes a path parameter, syntax isomorphic to file paths:
 *
 *     omitted / ""      current node's teaching document (default)
 *     the note keyword  current node's note document
 *     "Limits"         the node titled "Limits" in this goal (teaching document)
 *     "Limits/Notes"   the same node's note document
 *     "Limits/Squeeze"  walk inward from the goal root; reads more like a path
 *     "#3f2a…/Notes"    give the node id directly (links and api.node.list return it;
 *                       least likely to misidentify)
 *
 * Two properties that make parsing deterministic:
 * 1. **Within one goal titles (normalized) are unique** — addNode dedups by this, so
 *    any title segment hits at most one node in the goal, and the path needs no
 *    disambiguation.
 * 2. When it cannot walk through, fall back one step and look up by "the last title
 *    segment is unique in the goal". Multi-segment paths are thus only easier to
 *    read; a missing layer or a renamed middle layer still hits.
 *
 * Failure messages always carry "which child nodes exist under this node", so the
 * model fixes it in one turn without repeated probing — this is the key to whether
 * this api can be used.
 */

/** Which context to use when nodeId is omitted (relative path): goal + currently open node */
export interface PathScope {
  goalId: string
  currentNodeId: string | null
}

export interface ResolvedDoc {
  node: KnowledgeNode
  kind: DocKind
  /** Note name when kind is 'note'; undefined (= first / newly created) when only the note keyword is given without a name */
  note?: string
}

export type ResolveResult<T> = { ok: true; value: T } | { ok: false; message: string }

/** Spellings that refer to the "current node"; the model may write any of these, all recognized */
const CURRENT_ALIASES = new Set(['this', 'current', '.', '@'])

/** Document name spellings recognized case-insensitively */
function docKindOfWord(word: string): DocKind | null {
  const w = word.trim().toLowerCase()
  if (isDocKind(w)) return w
  if (w === 'teaching' || w === 'body' || w === 'outline') return 'teaching'
  if (w === 'note' || w === 'notes') return 'note'
  return null
}

export interface SplitDocPath {
  /** Each segment of the node part (title or #id) */
  segments: string[]
  kind: DocKind
  /** Which note; omitted means "this node's first note" */
  note?: string
}

/**
 * Split path into "node part", "document type", "which note".
 *
 * Difference from the one-note-per-node era: the document-type word **can be followed
 * by a note name**, e.g. "Limits/Notes/Mistake Book". So the criterion changed from "is the
 * last segment a document name" to "where is the first document noun" — before it
 * is the node path, after it the note name. The note keyword without a name still counts,
 * meaning the first note.
 *
 * When the node itself is named like the note keyword (such a node exists), it collides with this
 * word: then name the node by #id (api.node.list returns the id), as before.
 */
export function splitDocPath(path: string | undefined): SplitDocPath {
  const segments = (path ?? '')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean)

  // Support the real physical path pattern *.notes/<note-name>.md
  const notesIdx = segments.findIndex((s) => /\.notes$/i.test(s))
  if (notesIdx >= 0) {
    const nodeSeg = segments[notesIdx].replace(/\.notes$/i, '')
    const nodeSegments = [...segments.slice(0, notesIdx), nodeSeg]
    const noteName = segments.slice(notesIdx + 1).join('/').replace(/\.md$/i, '').trim()
    return { segments: nodeSegments, kind: 'note', ...(noteName ? { note: noteName } : {}) }
  }

  const i = segments.findIndex((s) => docKindOfWord(s) !== null)
  if (i < 0) return { segments, kind: 'teaching' }
  const kind = docKindOfWord(segments[i]) as DocKind
  if (kind === 'teaching') return { segments: segments.slice(0, i), kind }
  const note = segments.slice(i + 1).join('/').replace(/\.md$/i, '').trim()
  return { segments: segments.slice(0, i), kind, ...(note ? { note } : {}) }
}

function goalRoot(store: LearnStore, goalId: string): KnowledgeNode | undefined {
  // Target no longer has a "root document": the relative-path default entry takes the first node in the goal.
  return nodesOf(store).find((n) => n.goalId === goalId)
}

/** Walk up from any node to the top level (rootless forest compatible; first incoming edge on multi-parent) */
function ancestorsToTop(store: LearnStore, nodeId: string): string[] {
  const chain: string[] = []
  const seen = new Set<string>()
  let cur: string | null = nodeId
  while (cur && !seen.has(cur)) {
    seen.add(cur)
    chain.unshift(cur)
    const parent = store.edges.find((e) => e.to === cur)
    cur = parent?.from ?? null
  }
  return chain
}

/** Find a node by "id (# prefix)" or "title (unique in goal)", compatible with long-title truncated names and prefix fuzzy match */
export function findNodeByRef(store: LearnStore, goalId: string, ref: string): KnowledgeNode | undefined {
  const r = ref.trim()
  if (!r) return undefined
  if (r.startsWith('#')) {
    const id = r.slice(1).trim()
    return nodesOf(store).find((n) => n.id === id)
  }
  const byId = nodesOf(store).find((n) => n.id === r && (!goalId || n.goalId === goalId))
  if (byId) return byId
  const key = normalizeKey(r)
  const exact = nodesOf(store).find((n) => n.goalId === goalId && n.key === key)
  if (exact) return exact

  // Fallback 1: compare sanitizeSegment of titles (long titles truncated to 48 chars / pinyin / space-underscore compatible)
  const segR = sanitizeSegment(r).toLowerCase()
  const bySanitize = nodesOf(store).find(
    (n) => n.goalId === goalId && sanitizeSegment(n.title).toLowerCase() === segR,
  )
  if (bySanitize) return bySanitize

  // Fallback 2: if r is a prefix truncation, prefix-match the long title (fixes addressing misalignment from long-title truncation)
  const byPrefix = nodesOf(store).find(
    (n) =>
      n.goalId === goalId &&
      (n.title.startsWith(r) ||
        r.startsWith(n.title) ||
        sanitizeSegment(n.title).toLowerCase().startsWith(segR) ||
        segR.startsWith(sanitizeSegment(n.title).toLowerCase())),
  )
  if (byPrefix) return byPrefix

  return undefined
}

/* ---------- Strict path: for links written inside documents ---------- */

/** One segment → node, scoped to a candidate list; `#` prefixes never appear here (the link's `#` is a jump note) */
function matchSegmentIn(list: KnowledgeNode[], seg: string): KnowledgeNode | undefined {
  const s = seg.trim()
  if (!s) return undefined
  const byId = list.find((n) => n.id === s)
  if (byId) return byId
  const key = normalizeKey(s)
  if (key) {
    const byKey = list.find((n) => n.key === key)
    if (byKey) return byKey
  }
  const segLow = sanitizeSegment(s).toLowerCase()
  return list.find((n) => sanitizeSegment(n.title).toLowerCase() === segLow)
}

export type NodePathResult =
  | { ok: true; node: KnowledgeNode }
  /** `segment` is the piece that did not resolve, `depth` its index (0 = the first) — callers quote it verbatim */
  | { ok: false; segment: string; depth: number }

/**
 * Strict path → node, for in-document node links (`unyra:nodes/Biology/Cell metabolism`).
 *
 * The difference from resolveNode: **no fallback**. resolveNode serves the api, where a wrong path
 * must still land somewhere and the receipt lists candidates to fix it in one turn. A link that
 * silently opens an unrelated node is worse than a dead link, because the link *is* a claim about
 * structure: writing `A/B` claims "B hangs under A". If the chain does not hold (renamed, moved,
 * never existed), that claim is false and the click must say so, not pick the nearest node with
 * that title.
 *
 * Segment forms, mixed freely: a bare node id (global — ids do not repeat), or a node title
 * resolved inside one goal (an id wins over a title, so an id-shaped segment is never read as a
 * title). The first segment may sit at any depth; each following segment must be a real child of
 * the one before it.
 */
export function resolveNodePathStrict(
  store: LearnStore,
  goalId: string,
  segments: readonly string[],
): NodePathResult {
  const segs = segments.map((s) => s.trim()).filter(Boolean)
  if (!segs.length) return { ok: false, segment: '', depth: 0 }

  const inGoal = nodesOf(store).filter((n) => n.goalId === goalId)
  /*
   * Ids are global, titles are not: a link may name a node of another goal by id, but a title is
   * only looked up inside this goal — otherwise "细胞代谢" would jump between goals depending on
   * iteration order.
   */
  let here = matchSegmentIn(inGoal, segs[0]) ?? nodesOf(store).find((n) => n.id === segs[0])
  if (!here) return { ok: false, segment: segs[0], depth: 0 }

  for (let i = 1; i < segs.length; i++) {
    const kids = prereqIds(store, here.id)
      .map((id) => nodeById(store, id))
      .filter((n): n is KnowledgeNode => !!n)
    const next = matchSegmentIn(kids, segs[i])
    if (!next) return { ok: false, segment: segs[i], depth: i }
    here = next
  }
  return { ok: true, node: here }
}

/** Id chain from the top level to this node (including itself): breadcrumbs work even in a rootless forest */
export function nodeAncestry(store: LearnStore, nodeId: string): string[] {
  return ancestorsToTop(store, nodeId)
}

/** This node's title path in the goal, e.g. "Limits/Squeeze Theorem"; rootless forest likewise assembles from the top down */
export function nodePathOf(store: LearnStore, goalId: string, nodeId: string): string {
  const goal = store.goals.find((g) => g.id === goalId)
  const node = nodeById(store, nodeId)
  if (!goal || !node) return node?.title ?? nodeId
  return ancestorsToTop(store, nodeId)
    .map((id) => nodeById(store, id)?.title ?? id)
    .join('/')
}

/** Document full path, returned to the model to confirm "which one was changed" (note carries the name, otherwise it does not know which) */
export function docPathOf(
  store: LearnStore,
  goalId: string,
  nodeId: string,
  kind: DocKind,
  note?: string,
): string {
  const base = nodePathOf(store, goalId, nodeId)
  if (kind === 'note') return base + '/notes' + (note ? '/' + note : '')
  return base + '/teaching'
}

/** Candidate list: listed when the path cannot be found, so the model fixes it in one turn */
function candidatesText(store: LearnStore, goalId: string, from: KnowledgeNode | undefined): string {
  const own = from ? '[' + from.title + ']' : 'this goal'
  const children = from
    ? prereqIds(store, from.id)
        .map((id) => nodeById(store, id))
        .filter((n): n is KnowledgeNode => !!n)
    : []
  if (!children.length) {
    const all = nodesOf(store).filter((n) => n.goalId === goalId)
    if (!all.length) return own + ' has no nodes yet.'
    return (
      own + ' has no child nodes. All nodes in this goal: ' + all.slice(0, 20).map((n) => n.title).join(', ')
    )
  }
  const head = children.slice(0, 20).map((n) => n.title + ' (#' + n.id + ')')
  return own + ' existing children: ' + head.join(', ') + (children.length > 20 ? ' ...' : '')
}

/** path → node */
export function resolveNode(
  store: LearnStore,
  scope: PathScope,
  path: string | undefined,
): ResolveResult<KnowledgeNode> {
  const { segments } = splitDocPath(path)
  const current = scope.currentNodeId ? nodeById(store, scope.currentNodeId) : undefined

  if (!segments.length) {
    if (current) return { ok: true, value: current }
    return { ok: false, message: 'No node specified and none is open right now; start with api.node.list() to see available nodes' }
  }

  if (segments.length === 1) {
    const only = segments[0]
    if (CURRENT_ALIASES.has(only.toLowerCase())) {
      if (current) return { ok: true, value: current }
      return { ok: false, message: 'The "current node" does not exist right now; name a node with api.node.list()' }
    }
    const found = findNodeByRef(store, scope.goalId, only)
    if (found) return { ok: true, value: found }
    return {
      ok: false,
      message: 'No node named "' + only + '" in this goal. ' + candidatesText(store, scope.goalId, goalRoot(store, scope.goalId)),
    }
  }

  // Multi-segment: walk down segment by segment from the root (or some start)
  let cursor: KnowledgeNode | undefined
  let i = 0
  if (segments[0].startsWith('#')) {
    cursor = findNodeByRef(store, scope.goalId, segments[0])
    i = 1
  } else if (CURRENT_ALIASES.has(segments[0].toLowerCase())) {
    cursor = current
    i = 1
  } else {
    cursor = goalRoot(store, scope.goalId)
  }
  if (!cursor) {
    const fallback = findNodeByRef(store, scope.goalId, segments[segments.length - 1])
    if (fallback) return { ok: true, value: fallback }
    return {
      ok: false,
      message: 'Cannot find the start of path "' + segments.join('/') + '". ' + candidatesText(store, scope.goalId, undefined),
    }
  }

  let deepest: KnowledgeNode = cursor
  let here: KnowledgeNode = cursor
  for (; i < segments.length; i++) {
    const seg = segments[i]
    const kids: Array<KnowledgeNode | undefined> = prereqIds(store, here.id).map((id) => nodeById(store, id))
    const child = kids.find((n): n is KnowledgeNode => !!n && (n.key === normalizeKey(seg) || n.id === seg))
    if (!child) {
      /*
       * It cannot walk through. Multi-segment paths are only a "easier to read" spelling;
       * real location relies on title uniqueness within the goal, so fall back one step and
       * look up by the last segment directly — a missing layer or a renamed middle layer
       * still hits.
       */
      const fallback = findNodeByRef(store, scope.goalId, segments[segments.length - 1])
      if (fallback) return { ok: true, value: fallback }
      return {
        ok: false,
        message: 'Path "' + segments.join('/') + '" cannot be resolved: ' + candidatesText(store, scope.goalId, deepest),
      }
    }
    here = child
    deepest = child
  }
  return { ok: true, value: here }
}

/** path → node + document type + which note */
export function resolveDoc(
  store: LearnStore,
  scope: PathScope,
  path: string | undefined,
): ResolveResult<ResolvedDoc> {
  const { segments, kind, note } = splitDocPath(path)
  const nodePath = segments.join('/')
  const r =
    segments.length === 0 && scope.currentNodeId
      ? resolveNode(store, scope, undefined)
      : resolveNode(store, scope, nodePath || undefined)
  if (!r.ok) return r
  return { ok: true, value: { node: r.value, kind, ...(note ? { note } : {}) } }
}

/** How one document looks in the list */
export interface DocInfo {
  doc: DocKind
  /** Name shown to people (and the model): teaching document / note "Mistake Book" */
  label: string
  /** Note name; absent on teaching documents */
  note?: string
  chars: number
  empty: boolean
}

/**
 * All documents of a node and their word counts. The model looks here when it wants
 * to know "how many documents this node has and how much each says", without reading
 * the body into context first.
 *
 * Notes are **one row each** (name attached): so the model knows "which one to write
 * into"; reporting only one "note 120 chars" leaves it to guess a name, then get
 * "no such note". When there are no notes, give an empty-note placeholder row:
 * writing the note keyword auto-creates one, and that must be stated.
 */
export function docsInfoOf(node: KnowledgeNode): DocInfo[] {
  const teaching = node.docs?.teaching ?? ''
  const list: DocInfo[] = [
    { doc: 'teaching', label: 'Teaching document', chars: teaching.length, empty: !teaching.trim() },
  ]
  const notes = notesOf(node)
  for (const n of notes) {
    list.push({ doc: 'note', label: 'Note "' + n.name + '"', note: n.name, chars: n.content.length, empty: !n.content.trim() })
  }
  if (!notes.length) list.push({ doc: 'note', label: 'Note (none yet; one is created automatically on first write)', chars: 0, empty: true })
  return list
}

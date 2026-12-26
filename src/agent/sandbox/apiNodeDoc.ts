/**
 * The **signature and usage** for the `api.node` group — assembled live from
 * `learn/v4/registry`.
 *
 * Why a separate file: the registry no longer hand-writes 200-plus characters of business
 * rules (that is exactly where code and docs drift). Adding a node type means adding one
 * entry in the registry; the 9 api descriptions and the type list here follow along.
 * apiRegistry only places this group in the display order.
 */

import { ALL_NODE_KINDS, NODE_KIND_REGISTRY } from '../../learn/v4/registry'
import type { NodeKind } from '../../learn/v4/types'

export interface NodeApiSeed {
  name: string
  signature: string
  summary: string
  usage: string
  example: string
  trap?: string
  params?: string
  returns?: string
}

function kindLine(kind: NodeKind): string {
  const spec = NODE_KIND_REGISTRY[kind]
  return `  - ${kind} (${spec.label}): create accepts ${spec.agentDoc.createFields}; update can change ${spec.agentDoc.updateFields}`
}

/** 9-line type list: list them all at once, so the model need not trial-and-error each one */
export function nodeKindTable(): string {
  return ALL_NODE_KINDS.map(kindLine).join('\n')
}

export function nodeApiGroupSpec(): { intro: string; usage: string; example: string; apis: NodeApiSeed[] } {
  const table = nodeKindTable()
  return {
    intro: 'Flat node channel: list the whole graph / search title, body, and tags by regex → get(id) for one node (data + upstream/downstream) → claim / release for exclusive editing → create / update / edit / delete / link / unlink / groupAdd / groupRemove; help(kind) looks up fields on demand.',
    usage: `Nodes are the entire skeleton of learning data: doc / exam / superdoc / video / directory / file / web / classroom / group.
9 types are isomorphic: one id, one title, optional tags array, one data, and all relations are edges (no nested arrays, no object facade).

${table}

Rules:
- Claim before writing: \`node.claim(id)\` → write → \`node.release(id)\`. A claim is exclusive: while another agent holds it, reads and writes return \`NODE_CLAIMED\` with the holder's name; ask that agent in private chat instead of retrying. Reads never claim. System buttons (canvas "generate content", concept child doc, outline/classroom/superdoc dispatch) pre-claim with \`claimMode:"system"\` for the dispatched agent — write directly, do not re-claim, but always release when done.
- tags is a generic field: every type can carry a string array (e.g. ['math', 'review']); written by create / update({ tags }), cleared by update({ tags: [] }); node.search matches title, body, and tags together.
- Chapters attach directly to the parent doc: a chapter doc sets \`doc.parentId = parent doc id\` to become a child doc; all hierarchy is expressed with doc child documents.
- Sibling order is not an edge: creation order and canvas layout express learning order; never use \`node.link\` to chain sibling chapters sequentially (chapter 0 → chapter 1) — only explicit cross-branch prerequisites get edges.
- A group node is a sibling of its parent, not its parent: when a parent has more than 5 direct children, first create a group under that parent (parentId = parent id, data.memberIds empty), then use \`node.groupAdd(groupId, siblingId)\` to gather other same-parent children one by one. Collected nodes and the group are siblings; collecting does not change their parent-child relations or edges; but \`node.link(parentId, groupId)\` re-attaches all members of the group to that parent (each node still has only one upstream). Never re-parent collected nodes under the group, and never nest groups inside groups.
- list / search first, then act: every id comes from api.node.list() / api.node.search() (uuid, plain id — no hand-crafted \`o:\` / \`entry:\` prefixes).
- update is a field-level patch: pass only fields to change (title / tags / keys inside data), not a whole replacement.
- get's data is a shaped view: file hides allow/deny lists, video includes a binding summary — read on demand, do not write from memory.
- Universal linking: any type can link to any type, no type whitelist; each node has at most 1 upstream, unlimited downstream; only prevents self-links, cross-goal links, and cycles; group nodes are only mounted as downstream targets and cannot link further out.
- Goal = workspace; there is no longer a "root doc/home page" concept: new docs never auto-become the goal entry; \`isRoot\` is legacy compatibility only and always false for new goals — do not design around it.`,
    example: `const list = await api.node.list({ kind: 'doc' })
const doc = list.nodes[0]
const view = await api.node.get(doc.id)
await api.node.update(doc.id, { data: { teaching: view.data.teaching + '\\n\\n## Addendum' } })`,
    apis: [
      {
        name: 'list',
        signature: 'node.list({ kind?, goalId?, detached? }?)',
        summary: 'List the whole graph (current goal by default)',
        usage: 'Returns { ok, goalId, goalTitle, rootNodeId, rootPolicy, count, nodes }; each item { id, kind, title, tags?, claim?, goalId, isRoot, isGoalRoot, detached, parentIds, childIds, teachingLength?, hasTeaching? }. doc\'s teachingLength / hasTeaching are body summaries — no need to get each one to check emptiness. kind filters one type; detached:true shows only detached nodes, false only nodes with a parent. claim shows the exclusive editor. \`rootNodeId\` null is normal for a new goal; \`isRoot\` is legacy compatibility only — new goals have no entry doc.',
        example: `const docs = await api.node.list({ kind: 'doc' })`,
        params: 'kind?: one of 9 types; goalId?: current goal by default; detached?: boolean',
        returns: '{ ok, goalId, goalTitle, rootNodeId, rootPolicy, count, nodes: NodeLite[] }',
        trap: 'No entry pseudo-node and no "default root doc": rootNodeId=null is not an error; parentIds:[] just means a top-level goal node, not attached to a root. To see the whole goal call api.node.list() once. An explicit wrong goalId returns ok:false, not an empty array.',
      },
      {
        name: 'search',
        signature: 'node.search(pattern | { pattern, flags?, kind?, goalId?, detached? })',
        summary: 'Regex search node titles, bodies, and tags',
        usage: 'pattern is a regex string (also accepts /…/ literals); default flags=i; g / y are ignored to avoid unstable results. Searches title, readable body, and tags across all nodes in the current goal; returns { goalId, count, nodes }; each item is NodeLite plus matchedFields (title / content / tags) and snippet for content hits. Nodes claimed by another agent are excluded so their body does not leak. kind / detached / goalId narrow the scope; use node.get(uuid) for full content.',
        example: `const hits = await api.node.search('limit|derivative', { kind: 'doc' })\nconst tagged = await api.node.search('review', { flags: 'i' })`,
        params: 'pattern: regex string; flags?: default i; kind?: one of 9 types; goalId?: current goal by default; detached?: boolean',
        returns: '{ ok, goalId, pattern, flags, count, nodes: Array<NodeLite & { matchedFields: string[], snippet?: string }> }',
        trap: 'pattern is not a glob: write \`*\` as \`.*\`, escape special characters; empty pattern errors — use node.list for everything.',
      },
      {
        name: 'get',
        signature: 'node.get(id)',
        summary: 'Full view of one node (data plus upstream/downstream)',
        usage:
          'Returns a flat object (no node wrapper): { ok, id, kind, goalId, title, tags?, claim?, isRoot, detached, data, parents, children, path, updatedAt }.' +
          'claim is { agentId, agentName, claimMode: "agent" | "system", claimedByCurrentWork?, ... }: system means the host pre-claimed the node for this dispatch (write directly, then release); agent means a normal edit claim. claimedByCurrentWork is relative to the reading agent, so true means the current agent already holds it.' +
          'parents / children are [{ id, kind, title }]; path is the title array from top ancestor to this node, usable directly in the delivery ledger.' +
          'doc body is in res.data.teaching, not res.node.data.teaching. data is a shaped view (see help).',
        example: `const n = await api.node.get(id)\nconst teaching = n.data.teaching // ✅ doc body here\n// ❌ n.node.data.teaching is undefined`,
        returns: '{ ok, id, kind, goalId, title, tags?, claim?, isRoot, detached, data, parents, children, path, updatedAt }',
        trap: 'No n.content and no n.node: body is in res.data.teaching; write with api.node.update(uuid, { data }) or partial replacement with api.node.edit. A node claimed by another agent returns NODE_CLAIMED instead of its content.',
      },
      {
        name: 'create',
        signature: 'node.create({ kind, title, tags?, data?, parentId?, goalId? })',
        summary: 'Create a node (optionally attached under a parent)',
        usage: 'kind and title are required (same title does not auto-reuse). tags is an optional string array shared by all types. With parentId the edge is created in the same transaction; validity is checked by the engine (each node has at most one upstream / no cycles). Omit goalId for the current goal. Creating also claims the node for you: the receipt carries claimedBy + mustRelease + releaseHint, so release every created id (doc, file, group) before finishing — an unreleased node force-wakes you later. Returns { ok, persisted, id, node, diagnostics?, warnings? }. persisted:true is verified by host read-back after commit; if read-back fails the receipt is { ok:false, code:"NODE_WRITE_LOST", persisted:false, id, error } — never assume success from an id alone. Doc body format reminders appear in both diagnostics and warnings.',
        example: `const doc = await api.node.create({ kind: 'doc', title: 'Limits', tags: ['math'] })\nconst chapter = await api.node.create({ kind: 'doc', title: 'Functions', parentId: doc.id })`,
        returns: '{ ok, persisted: true, id, node: { id, kind, title, goalId, tags? }, diagnostics?, warnings? } | { ok: false, code: "NODE_WRITE_LOST", persisted: false, id, error }',
        trap: 'Chapters use parentId=parent doc directly; never chain sibling chapters with node.link. A group node uses parentId=parent of collected nodes; it is not the members\' parent.',
      },
      {
        name: 'createMany',
        signature: 'node.createMany({ items: [{ kind, title, tags?, data?, parentId?, ref?, goalId? }] })',
        summary: 'Create up to 20 nodes in one call (one commit, one read-back)',
        usage: 'Preferred over repeated node.create when adding several sources/chapters (§2 of the feedback: serial node.create calls dominated wait time). Each item has the same fields as node.create. Optional ref: alias later items may use as parentId: "ref" (or reference a real id). All created nodes commit atomically once, then are read-back verified. Returns { ok, persisted, count, nodes:[{ index, id, kind, title, goalId, ref?, reused?, warnings? }], partial?, failed?:[{ index, error }] }; if all items fail ok:false with error; if a read-back misses ok:false code:"NODE_WRITE_LOST" with lostIds and created (the landed subset).',
        example: `const r = await api.node.createMany({ items: [
  { kind: 'doc', title: 'Limits', ref: 'doc' },
  { kind: 'file', title: 'Wikipedia: Limit', parentId: 'doc', data: { fileKind: 'web', url: 'https://en.wikipedia.org/wiki/Limit_(mathematics)' } },
] })`,
        returns: '{ ok, persisted?: true, count, ids: string[], nodes: [...], partial?, failed? } | { ok: false, code: "NODE_WRITE_LOST", persisted: false, lostIds, ids, created, error }',
        trap: 'Do not use for exam/superdoc/classroom kinds; same-URL web sources reuse an existing file node in the goal and the reused entry returns placement / parentIds / existingParentId / note. A reused node stays under its existing parent and is only linked when detached, so do not assume the requested parentId. A failed item does not block the others; check failed[] and retry only those. The receipt is an object, not an array: destructuring it as a tuple throws "(intermediate value) is not iterable" after the nodes were already created — read ids / nodes instead, and never re-create on that error.',
      },
      {
        name: 'update',
        signature: 'node.update(id, { title?, tags?, data? })',
        summary: 'Change title, tags, or business fields (field-level patch)',
        usage: 'Changes only given keys: title, tags, and field names inside data. Pass an empty array to clear tags. Validation lives in each type\'s validateUpdate (doc runs LaTeX guard + quote format + asset existence + component fence/formula delimiter checks; exam attempts are never overwritten; video input freezes after confirmed). Returns { ok, persisted, node, diagnostics?, warnings? } — diagnostics / warnings are "writable but not advised" hints, not failures; persisted:true is host read-back verified (failure → ok:false code:"NODE_WRITE_LOST").',
        example: `await api.node.update(docId, { tags: ['review'] })\nawait api.node.update(docId, { data: { description: 'Intuitive definition of a limit' } })`,
        returns: '{ ok, persisted: true, node, diagnostics?, warnings? } | { ok: false, code: "NODE_WRITE_LOST", persisted: false, id, error }',
        params: 'title?: string; tags?: string[] (empty array clears); data?: keys from that type\'s updateFields',
        trap: 'Not a whole replacement: omitted fields stay as-is; updating exam paper does not touch attempts. To change one body fragment use node.edit, do not write the whole body back — and never spread a data object that came back from node.get into update (it carries an annotations array, so the "patch" rewrites far more than intended). Claim first: an unclaimed node rejects the write; another agent\'s claim returns NODE_CLAIMED.',
      },
      {
        name: 'edit',
        signature:
          'node.edit(id, { replace: { find, with, all? } | edits: [{ find, with, all? }] | range: { start, end, text } | append: string | prepend: string })',
        summary: 'Partial body edit for docs (no whole-body rewrite)',
        usage:
          'Works on doc only; still runs validateUpdate checks afterward. Pick one of four forms:' +
          'replace: { find, with, all? } for exact replacement; edits: [{ find, with, all? }] for sequential replacements (max 20);' +
          'range: { start, end, text } for character-range replacement (end exclusive); append / prepend: string.' +
          'If find matches multiple times without all:true it fails directly to avoid accidental edits. Returns { ok, persisted, id, replaced, teachingLength, diagnostics?, warnings? }; persisted:false means the post-commit read-back missed the change (ok:false code:"NODE_WRITE_LOST").',
        example: `await api.node.edit(docId, { replace: { find: 'old conclusion', with: 'new conclusion' } })\nawait api.node.edit(docId, { edits: [{ find: 'A', with: 'B' }, { find: 'C', with: 'D' }] })\nawait api.node.edit(docId, { append: '\\n\\n## Addendum' })`,
        returns: '{ ok, persisted: true, id, replaced, teachingLength, diagnostics?, warnings? } | { ok: false, code: "NODE_WRITE_LOST", persisted: false, id, error }',
        trap: 'find is exact plain-string matching, not regex; multiple matches require all:true. Other node types still use node.update. Claim first; another agent\'s claim returns NODE_CLAIMED.',
      },
      {
        name: 'delete',
        signature: 'node.delete(id)',
        summary: 'Delete a node (without cascading to children)',
        usage: 'Deletes the node and all its edges; child nodes are not deleted, only become detached (detached:true). In the same transaction cascade-cleans coordinates / temp variables / drafts / favorites; glossary entries sourced from it only clear the source and keep the entry. Goals no longer have a root — deleting any doc never auto-promotes another node. Returns { ok, deletedId, detachedChildIds }.',
        example: `const r = await api.node.delete(docId)\n// r.detachedChildIds lists children to re-attach after disconnection`,
        returns: '{ ok, deletedId, detachedChildIds }',
        trap: 'Deleting a doc does not delete downstream: they become detached; call delete on each if needed. Claim first; another agent\'s claim returns NODE_CLAIMED',
      },
      {
        name: 'link',
        signature: 'node.link(fromId, toId)',
        summary: 'Add an edge (upstream → downstream)',
        usage: 'All constraints checked by the engine: both ends exist, same goal, no self-link, downstream has no parent (each node at most 1 upstream), no cycles; no type whitelist — any two types can link. Failure returns { ok:false, error } stating which rule failed. Prefer api.node.create({ parentId: parentDocId }) for chapters; never build sibling chains with link.',
        example: `await api.node.link(docId, chapterId)`,
        trap: 'Any node that already has a parent rejects new links (only one upstream per node); downstream count is unlimited. Chaining sibling chapters is not a tree — order is expressed by creation order',
      },
      {
        name: 'unlink',
        signature: 'node.unlink(fromId, toId)',
        summary: 'Remove an edge',
        usage: 'Removes only this edge without touching the nodes. A downstream left without a parent becomes detached (detached:true) and can attach to another upstream.',
        example: `await api.node.unlink(docId, chapterId)`,
        trap: 'unlink ≠ delete: the node and body remain, only the relation is gone',
      },
      {
        name: 'groupAdd',
        signature: 'node.groupAdd(groupId, memberId)',
        summary: 'Add a same-parent sibling node into a group card',
        usage: 'Adds a reference only: group must exist; memberId and group must share a parent, or one side has no parent yet (engine fills in the same parent). Member parent relation and existing edges are untouched; nodes already in another group card are rejected. Returns { ok, groupId, memberId }.',
        example: `const group = await api.node.create({ kind: 'group', title: 'Basic concepts', tags: ['group'], parentId: parentId })\nawait api.node.groupAdd(group.id, siblingA)\nawait api.node.groupAdd(group.id, siblingB)`,
        trap: 'A group node is not the members\' parent: do not set member parentId to group or node.link(group, member). The goal root node and another group cannot be collected; members must share a parent. Note node.link(parent, group) is different: it attaches all members of group under that parent.',
      },
      {
        name: 'groupRemove',
        signature: 'node.groupRemove(groupId, memberId)',
        summary: 'Remove a node from a group card',
        usage: 'Removes only the reference; does not delete the node or change parent/edges; idempotent ok when not in the card.',
        example: `await api.node.groupRemove(group.id, siblingA)`,
        trap: 'After removal the member is still a child of the original parent, not detached.',
      },
      {
        name: 'claim',
        signature: 'node.claim(id)',
        summary: 'Claim a node for exclusive editing',
        usage: 'Call before writing a node. Returns { ok, id, claim: { agentId, agentName, claimMode: "agent" | "system", claimedByCurrentWork?, agentVoice?, at }, note }. The claim is persisted on the node and shown in the topology; other agents cannot read or write it until release. Claiming a node already held by the same agent is idempotent; another holder returns { ok:false, code:"NODE_CLAIMED", claimedBy, error }. Reads never claim. System-dispatched writes arrive with claimMode:"system" and claimedByCurrentWork:true — write directly, do not claim again, but release when finished.',
        example: `await api.node.claim(docId)\nawait api.node.edit(docId, { append: '\\n\\n## Addendum' })\nawait api.node.release(docId)`,
        returns: '{ ok, id, claim, note } | { ok:false, code:"NODE_CLAIMED", claimedBy, error }',
        trap: 'A claim is not a read lock for the owner: you may keep reading the node. Do not leave it claimed at the end of the turn — the host will wake you with a reminder.',
      },
      {
        name: 'release',
        signature: 'node.release(id) | node.release([id, id, ...])',
        summary: 'Release one edit claim, or a whole batch in one call',
        usage: 'Call as soon as the write batch finishes. Pass an array to release every id from this turn in one call instead of one execute per id. Only the holder may release; another agent gets { ok:false, code:"NODE_CLAIMED", claimedBy, error }. Releasing an unclaimed node is a no-op success. Release is required even when the write failed or nothing changed.',
        example: `await api.node.release([docId, ...sourceIds])`,
        returns: 'single id: { ok, id, released:true } | { ok:false, code:"NODE_CLAIMED", claimedBy, error }; array: { ok, released: string[], releasedCount, failed?: [{ id, error, claimedBy? }] }',
        trap: 'Forgetting release blocks every other agent and triggers a forced wake-up for this agent. Do not spend three turns on closing: release the batch, node.list once to confirm, task.submit and host.send can all run in the same execute block.',
      },
      {
        name: 'help',
        signature: 'node.help(kind?)',
        summary: 'Look up type fields and topology rules on demand',
        usage: 'Without kind returns a one-line overview of all 9 types; with kind returns that type\'s label / summary / createFields / updateFields and general topology rules, plus the generic tags field note. Read it before acting — do not write fields from memory.',
        example: `const h = await api.node.help('exam')`,
        trap: 'help is generated live from the registry — field lists come from it, not from past conversation',
      },
    ],
  }
}
/**
 * `api.node.*` — the V4 **flat node channel**: 14 stateless, value-returning functions.
 *
 * Difference from the old v2 channel (this stage exists to eliminate the latter):
 * - No node object, no `invoke` proxy call, no one-off ceremony like `brief` / `finish`;
 * - No `object: true` manifest, and no two hand-written implementations ("host facade +
 *   Worker facade") — the receipt is pure JSON, structurally clonable across the Worker
 *   boundary;
 * - Target = workspace, no more "root document/home page": a new doc does not auto-grab
 *   root, `isRoot` is only a legacy-data compatibility display, business code keys off
 *   goalId.
 *
 * All read/write lands on `learn/v4/{ops,graph,registry}` (injected via `V4NodeHost`), so
 * "canvas / Agent / future UI" go through the **same set of operators**.
 */

import { childrenOf, inEdgesOf, isDetached, outEdgesOf, parentsOf } from '../../../learn/v4/graph'
import { ALL_NODE_KINDS, NODE_KIND_REGISTRY, getKindSpec, kindLabel } from '../../../learn/v4/registry'
import { addGroupMember, createNode, deleteNode, linkNodes, removeGroupMember, unlinkNodes, updateNode } from '../../../learn/v4/ops'
import { normalizeTags } from '../../../learn/v4/tags'
import { matchNodeFields } from '../nodeSearch'
// With no host the whole group is not registered (registerV4NodeApi returns on its first line), so no placeholder copy is referenced
import type { NodeKind, NodeRecord, V4GraphSlice } from '../../../learn/v4/types'
import type { V4NodeHost } from '../../../learn/v4/nodeHost'
import { claimNodeInSlice, claimViewOf, releaseNodeInSlice, sameClaimActor, type ClaimActor } from '../../../learn/v4/claims'
import type { NodeClaim } from '../../../learn/v4/model'
import { asRecord, asText } from '../refs'
import { wrapApi } from '../wrap'
import type { SandboxCall } from '../types'

const KINDS = new Set<string>(ALL_NODE_KINDS)

const kindOf = (raw: string): NodeKind | null => (KINDS.has(raw) ? (raw as NodeKind) : null)

const actorOf = (host: V4NodeHost): ClaimActor | null => host.actor?.() ?? null

function readBlocked(host: V4NodeHost, node: NodeRecord): string | null {
  const actor = actorOf(host)
  if (!actor || !node.claim || sameClaimActor(node.claim, actor)) return null
  return `Node "${node.title}" is already claimed by ${node.claim.agentName}; the current agent cannot read it. To read or write, message that agent privately and wait until it releases the node.`
}

function parentWriteBlocked(host: V4NodeHost, state: V4GraphSlice, parentId: string): string | null {
  if (!parentId) return null
  const parent = state.nodes[parentId]
  return parent ? writeBlocked(host, parent) : null
}

function writeBlocked(host: V4NodeHost, node: NodeRecord): string | null {
  const actor = actorOf(host)
  // No actor = host / legacy test path: keep the old permissive behaviour instead of inventing a claim.
  if (!actor) return null
  if (!node.claim) {
    return `Node "${node.title}" has not been claimed: call api.node.claim("${node.id}") before writing. Only writes need a claim; reading does not.`
  }
  if (node.claim.agentId !== actor.id) {
    return `Node "${node.title}" is already claimed by ${node.claim.agentName}; the current agent cannot write to it. Message that agent privately and wait until it releases the node.`
  }
  return null
}

/**
 * Post-commit read-back: a success receipt is only valid if the write is actually visible in the
 * host snapshot. Guards against a stale/overwriting store writer turning a write into a silent rollback.
 */
function writeLanded(host: V4NodeHost, expected: NodeRecord): boolean {
  const after = host.slice().nodes[expected.id]
  if (!after) return false
  if (after === expected) return true
  return (
    after.kind === expected.kind &&
    after.title === expected.title &&
    after.updatedAt === expected.updatedAt &&
    JSON.stringify(after.data) === JSON.stringify(expected.data)
  )
}

function lostWriteReceipt(id: string) {
  return {
    ok: false as const,
    code: 'NODE_WRITE_LOST',
    persisted: false as const,
    id,
    error:
      `Write to node "${id}" did not persist after commit (receipt withheld). Call api.node.list() or api.node.get() to read the live state; retry once only if the change is missing. If it fails again, report the failure instead of assuming success.`,
  }
}

function isRootOf(state: V4GraphSlice, node: NodeRecord): boolean {
  return state.goals.find((g) => g.id === node.goalId)?.rootNodeId === node.id
}

/** List entry: only the fields needed to "find a node / see topology" */
interface NodeLite {
  id: string
  kind: NodeKind
  title: string
  /** Semantic tag list: searchable by node.search, carried out by node.list / node.get */
  tags?: string[]
  /** Exclusive editor, when claimed */
  claim?: NodeClaim
  goalId: string
  /** Compatibility field: equivalent to isGoalRoot, kept for old callers; do not treat it as "current goal root" */
  isRoot: boolean
  /** true = this node is the root node of its own goalId's target, not "the currently active goal root" */
  isGoalRoot: boolean
  detached: boolean
  /** First upstream parent id (convenience mirror of parentIds[0]; null on a top-level / rootless node) */
  parentId: string | null
  parentIds: string[]
  childIds: string[]
  /** Document-specific summary: lets list judge whether the body is empty without a per-entry get */
  teachingLength?: number
  hasTeaching?: boolean
  /** Last modification time (epoch ms), lets timeline reconstruction avoid per-node get calls */
  updatedAt: number
}

function liteOf(state: V4GraphSlice, node: NodeRecord): NodeLite {
  const teaching = node.kind === 'doc' ? (node.data as { teaching?: unknown }).teaching : undefined
  const parentIds = parentsOf(state, node.id)
  return {
    id: node.id,
    kind: node.kind,
    title: node.title,
    ...(node.tags?.length ? { tags: node.tags } : {}),
    ...(node.claim ? { claim: claimViewOf(node.claim) } : {}),
    goalId: node.goalId,
    isRoot: isRootOf(state, node),
    isGoalRoot: isRootOf(state, node),
    detached: isDetached(state, node.id),
    parentId: parentIds[0] ?? null,
    parentIds,
    childIds: childrenOf(state, node.id),
    updatedAt: node.updatedAt,
    ...(typeof teaching === 'string'
      ? { teachingLength: teaching.length, hasTeaching: teaching.trim().length > 0 }
      : {}),
  }
}

/** Relation entry: keep only id / type / title */
function relationOf(state: V4GraphSlice, id: string) {
  const n = state.nodes[id]
  return n ? { id, kind: n.kind, title: n.title } : { id, kind: 'doc' as NodeKind, title: id }
}

/** Title path from the goal root to this node; used to write "goal / chapter / document" in the delivery ledger */
function pathOf(state: V4GraphSlice, node: NodeRecord): string[] {
  const titles: string[] = [node.title]
  const seen = new Set<string>([node.id])
  let current = node
  for (;;) {
    const parentId = parentsOf(state, current.id)[0]
    if (!parentId || seen.has(parentId)) break
    const parent = state.nodes[parentId]
    if (!parent) break
    titles.unshift(parent.title)
    seen.add(parentId)
    current = parent
  }
  const goal = state.goals.find((g) => g.id === node.goalId)
  if (goal?.title && titles[0] !== goal.title) titles.unshift(goal.title)
  return titles
}

type ApplyTeachingResult =
  | { ok: true; teaching: string; replaced: number }
  | { ok: false; error: string }

/** node.edit partial replacement: touch only the specified segment, no longer whole-document read-modify-write */
function applyTeachingEdit(current: string, input: Record<string, unknown>): ApplyTeachingResult {
  const shapes =
    'replace: { find, with, all? } (find is the old string, with is the new string); edits: [{ find, with, all? }] (max 20 items); ' +
    'range: { start, end, text } (end exclusive); append / prepend: string'
  const example = 'await api.node.edit(id, { replace: { find: "old conclusion", with: "new conclusion" } })'
  const modes = ['replace', 'edits', 'range', 'append', 'prepend'].filter((k) => input[k] !== undefined)
  if (modes.length === 0) {
    return {
      ok: false,
      error: 'node.edit needs one of replace / edits / range / append / prepend. Correct shape: ' + shapes + '. Example: ' + example,
    }
  }
  if (modes.length > 1) {
    return { ok: false, error: 'node.edit accepts only one edit mode at a time: ' + modes.join(' / ') }
  }

  const applyOne = (teaching: string, raw: unknown, label: string): ApplyTeachingResult => {
    const spec = asRecord(raw)
    const find = asText(spec.find)
    if (!find) {
      return {
        ok: false,
        error:
          label +
          ' needs a non-empty find (old string).' +
          (label === 'replace' || label.startsWith('edits[') ? 'Shape: { find, with, all? }; example: ' + example : ''),
      }
    }
    const withText = typeof spec.with === 'string' ? spec.with : typeof spec.to === 'string' ? spec.to : null
    if (withText === null) {
      return {
        ok: false,
        error:
          label +
          ' needs with (replacement text; may be an empty string). replace / edits use { find, with, all? }, not content / replacement fields.',
      }
    }
    const count = teaching.split(find).length - 1
    if (count === 0) return { ok: false, error: `${label} could not find the segment to replace: ${find.slice(0, 80)}` }
    if (count > 1 && spec.all !== true) {
      return { ok: false, error: `${label} matched ${count} places, not written; add all: true to replace all, or make find more specific` }
    }
    return { ok: true, teaching: teaching.split(find).join(withText), replaced: spec.all === true ? count : 1 }
  }

  if (input.replace !== undefined) {
    // A common miss: several {find,with} objects crammed into `replace`. Name the correct field
    // instead of letting applyOne fall through with "needs a non-empty find".
    if (Array.isArray(input.replace)) {
      return {
        ok: false,
        error:
          'replace takes one { find, with, all? } object, but got an array. For several replacements use `edits: [{ find, with }, ...]` (max 20) — that is the supported shape.',
      }
    }
    return applyOne(current, input.replace, 'replace')
  }

  if (input.edits !== undefined) {
    if (!Array.isArray(input.edits) || input.edits.length === 0) {
      return { ok: false, error: 'edits needs a non-empty array of { find, with, all? }' }
    }
    if (input.edits.length > 20) return { ok: false, error: 'edits allows at most 20 items per call' }
    let teaching = current
    let replaced = 0
    for (let i = 0; i < input.edits.length; i++) {
      const one = applyOne(teaching, input.edits[i], `edits[${i}]`)
      if (!one.ok) return one
      teaching = one.teaching
      replaced += one.replaced
    }
    return { ok: true, teaching, replaced }
  }

  if (input.range !== undefined) {
    const spec = asRecord(input.range)
    const start = typeof spec.start === 'number' ? spec.start : NaN
    const end = typeof spec.end === 'number' ? spec.end : NaN
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > current.length) {
      return { ok: false, error: `Invalid range start / end: start=${String(spec.start)} end=${String(spec.end)}, body length ${current.length}` }
    }
    const text = typeof spec.text === 'string' ? spec.text : ''
    return { ok: true, teaching: current.slice(0, start) + text + current.slice(end), replaced: 1 }
  }

  if (input.append !== undefined) {
    if (typeof input.append !== 'string') return { ok: false, error: 'append must be a string' }
    return { ok: true, teaching: current + input.append, replaced: 1 }
  }

  if (typeof input.prepend !== 'string') return { ok: false, error: 'prepend must be a string' }
  return { ok: true, teaching: input.prepend + current, replaced: 1 }
}

function helpText(kind: NodeKind): Record<string, unknown> {
  const spec = NODE_KIND_REGISTRY[kind]
  return {
    kind,
    label: spec.label,
    summary: spec.agentDoc.summary,
    topology: 'Universal linking: any type can link to any type; each node has at most 1 upstream, unlimited downstream.',
    ...(kind === 'group'
      ? {
          groupTopology:
            'A group node sits under a parent (parentId = that parent) and collects other same-parent children as siblings: create it when a parent has more than 5 direct children, then call node.groupAdd(groupId, siblingId) for each member. Collecting changes no parent-child edge and no link; never re-parent a member under the group and never nest groups inside groups. node.link(parentId, groupId) attaches all members of the group to that parent together (each member still has one upstream).',
        }
      : {}),
    get: 'node.get(id) returns a flat object: { ok, id, kind, goalId, title, tags?, claim?, isRoot, isGoalRoot, detached, data, parents, children, path, updatedAt }. doc body is in res.data.teaching, not res.node.data.teaching; path is the title path array.',
    getExample:
      'const n = await api.node.get(id)\nconst teaching = n.data.teaching // ✅ doc body\nconst where = n.path.join(" / ") // goal / chapter / doc\n// ❌ n.node.data.teaching is undefined',
    ...(kind === 'doc'
      ? {
          editVsUpdate:
            'Small fixes go through node.edit({ replace: { find, with, all } }): it patches exactly the matched text and proves the change by the length delta. node.update({ data }) is a full write — everything you pass becomes the new body, description and annotation list, so spreading a data object that came back from node.get (it carries an annotations array) rewrites more than you meant. Use update for a real rewrite, edit for a repair.',
        }
      : {}),
    rootMeaning:
      'isRoot / isGoalRoot only means "whether this node is the root of the goal matching its own goalId", not "the root of the goal currently being worked on". New goals have no entry document; rootNodeId null is normal; parentIds:[] / parentId:null / detached:true just means a top-level node under a rootless goal — a normal state, not an error or missing delivery. node.list\'s rootPolicy explains this; do not create a root doc just to attach a root.',
    listShape:
      'node.list() returns { ok, goalId, goalTitle, rootNodeId, rootPolicy, count, nodes }; each node carries updatedAt (epoch ms), parentId (first parent or null), parentIds, childIds; doc nodes carry teachingLength / hasTeaching, no need to get to check empty body. rootNodeId null is handled as a top-level goal node, not an error.',
    createFields: spec.agentDoc.createFields,
    updateFields: spec.agentDoc.updateFields,
    ...(kind === 'file'
      ? {
          viewerMeta:
            'file node data.viewerMeta only has: chars (superdoc visible body char count, not HTML length), scenes (classroom scene count), questions / attempts (exam question count and attempt count), examKind / level / minutes. No sources field; it is ignored if written. After files.write writes .exam.xml / .lesson.xml / superdoc HTML the system syncs these values automatically — do not write them by hand.',
        }
      : {}),
    tags: 'Shared by all types: optional string array. Writable via node.create / node.update({ tags }); node.update({ tags: [] }) clears; node.search searches tags.',
  }
}

/** Register the 12 `api.node.*` entries (order is registration order, matching the registry's display order) */
export function registerV4NodeApi(api: Record<string, unknown>, host: V4NodeHost | undefined, log: SandboxCall[]): void {
  if (!host) return
  const state = (): V4GraphSlice => host.slice()

  wrapApi(api, 'node.list', (args) => {
    const f = asRecord(args[0])
    const kind = typeof f.kind === 'string' ? kindOf(f.kind) : null
    const explicitGoal = typeof f.goalId === 'string' && f.goalId.trim() ? f.goalId.trim() : ''
    const goalId = explicitGoal || host.goalId()
    const wantDetached = typeof f.detached === 'boolean' ? f.detached : undefined
    const s = state()
    const goal = goalId ? s.goals.find((g) => g.id === goalId) : undefined
    // When a goalId is explicitly given but not found, cannot return an empty array and leave the caller to guess "goal empty" vs "id misspelled"
    if (explicitGoal && !goal) {
      return { ok: false, error: `Goal ${explicitGoal} does not exist; call api.node.list() without goalId to see the current goal` }
    }
    const nodes = Object.values(s.nodes)
      .filter((n) => (goalId ? n.goalId === goalId : true))
      .filter((n) => (kind ? n.kind === kind : true))
      .filter((n) => (wantDetached === undefined ? true : isDetached(s, n.id) === wantDetached))
      .map((n) => liteOf(s, n))
    return {
      ok: true,
      goalId: goalId || null,
      goalTitle: goal?.title ?? null,
      rootNodeId: goal?.rootNodeId ?? null,
      rootPolicy:
        'goal-workspace: no auto root; null rootNodeId is normal; detached=true / parentIds:[] / parentId:null on a rootless goal is a normal top-level node, not an error — check the delivery ledger before blaming topology',
      count: nodes.length,
      nodes,
    }
  }, log)

  wrapApi(api, 'node.search', (args) => {
    const first = args[0]
    const f =
      typeof first === 'string' || first instanceof RegExp
        ? asRecord(args[1])
        : asRecord(first)
    const pattern =
      first instanceof RegExp
        ? first.source
        : typeof first === 'string'
          ? first
          : asText(f.pattern ?? f.regex ?? f.query).trim()
    if (!pattern) {
      return { ok: false, error: 'node.search needs a regex: node.search(\'limit|derivative\', { kind: \'doc\' })' }
    }
    const rawFlags = first instanceof RegExp ? first.flags : (typeof f.flags === 'string' ? f.flags : 'i')
    // g / y carry lastIndex state; the search only checks "whether it matches", so strip them uniformly to keep this batch of node results from drifting.
    const flags = [...new Set(rawFlags.replace(/[gy]/g, '').split(''))].join('')
    let re: RegExp
    try {
      re = new RegExp(pattern, flags)
    } catch (e) {
      return { ok: false, error: 'Invalid regex: ' + (e instanceof Error ? e.message : String(e)) }
    }
    const kindRaw = typeof f.kind === 'string' ? f.kind.trim() : ''
    const kind = kindRaw ? kindOf(kindRaw) : null
    if (kindRaw && !kind) {
      return { ok: false, error: 'kind must be one of: ' + ALL_NODE_KINDS.join(' / ') }
    }
    const goalId = typeof f.goalId === 'string' && f.goalId.trim() ? f.goalId.trim() : host.goalId()
    const wantDetached = typeof f.detached === 'boolean' ? f.detached : undefined
    const s = state()
    const actor = actorOf(host)
    const nodes = Object.values(s.nodes)
      .filter((n) => (goalId ? n.goalId === goalId : true))
      .filter((n) => (kind ? n.kind === kind : true))
      .filter((n) => (wantDetached === undefined ? true : isDetached(s, n.id) === wantDetached))
      // A node held by another agent is not searchable by content: its body / snippet must not leak.
      .filter((n) => !(n.claim && actor && n.claim.agentId !== actor.id))
      .map((n) => ({ node: n, match: matchNodeFields(n, re) }))
      .filter(({ match }) => match.fields.length > 0)
      .sort((a, b) => b.node.updatedAt - a.node.updatedAt || a.node.title.localeCompare(b.node.title, 'zh'))
      .map(({ node, match }) => ({
        ...liteOf(s, node),
        matchedFields: match.fields,
        ...(match.snippet ? { snippet: match.snippet } : {}),
      }))
    return { ok: true, goalId: goalId || null, pattern, flags, count: nodes.length, nodes }
  }, log)

  wrapApi(api, 'node.get', (args) => {
    const id = asText(args[0]).trim()
    if (!id) return { ok: false, error: 'node.get needs a node id (look it up in api.node.list())' }
    const s = state()
    const actor = actorOf(host)
    const node = s.nodes[id]
    if (!node) return { ok: false, error: 'No node with id "' + id + '"; call api.node.list() to confirm the live state (it may have been deleted, or an earlier write did not persist)' }
    const blocked = readBlocked(host, node)
    if (blocked) return { ok: false, code: 'NODE_CLAIMED', claimedBy: claimViewOf(node.claim, actor), error: blocked }
    const spec = getKindSpec(node.kind)
    const parents = inEdgesOf(s, id).map((e) => relationOf(s, e.from))
    const children = outEdgesOf(s, id).map((e) => relationOf(s, e.to))
    const view = spec.toAgentView?.(node as never, s)
    return {
      ok: true,
      id: node.id,
      kind: node.kind,
      goalId: node.goalId,
      title: node.title,
      ...(node.tags?.length ? { tags: node.tags } : {}),
      ...(node.claim ? { claim: claimViewOf(node.claim, actor) } : {}),
      isRoot: isRootOf(s, node),
      isGoalRoot: isRootOf(s, node),
      detached: isDetached(s, node.id),
      data: view ?? node.data,
      parents,
      children,
      path: pathOf(s, node),
      updatedAt: node.updatedAt,
    }
  }, log)

  wrapApi(api, 'node.create', (args) => {
    const input = asRecord(args[0])
    const kind = typeof input.kind === 'string' ? kindOf(input.kind) : null
    if (!kind) return { ok: false, error: 'kind must be one of: ' + ALL_NODE_KINDS.join(' / ') }
    if (kind === 'superdoc' || kind === 'classroom') {
      return {
        ok: false,
        error:
          kind === 'superdoc'
            ? 'Super documents are now .html + file nodes under files. First api.files.write the HTML (including <meta name="unyra-viewer" content="superdoc">), then node.create({ kind:"file", data:{ fileKind:"local", url:"@files/superdocs/…", viewer:"superdoc" } })'
            : 'Classrooms are now .lesson.xml + file nodes under files. First api.classroom.xml(course) for XML, api.files.write to disk, then node.create({ kind:"file", data:{ fileKind:"local", url:"@files/classrooms/….lesson.xml", viewer:"classroom" } })',
      }
    }
    if (kind === 'exam') {
      return {
        ok: false,
        error:
          'Exams are now .exam.xml + file nodes under files (open-book: .open.exam.xml). Call api.exam.create({ title, kind, level, minutes, questions }) directly; it writes the XML under the goal files and reuses an empty exam shell on the canvas.',
      }
    }
    const title = asText(input.title).trim()
    const reason = host.guard?.('create', kind, input)
    if (reason) return { ok: false, error: reason }
    const goalId = typeof input.goalId === 'string' && input.goalId.trim() ? input.goalId.trim() : host.goalId()
    if (!goalId) return { ok: false, error: 'No learning goal yet; cannot create a node' }
    const tags = normalizeTags(input.tags)
    const payload = input as { data?: unknown; parentId?: string }
    const requestedParentId = typeof payload.parentId === 'string' && payload.parentId ? payload.parentId : ''
    const parentBlocked = parentWriteBlocked(host, state(), requestedParentId)
    if (parentBlocked) return { ok: false, code: 'NODE_CLAIMED', error: parentBlocked }
    /*
     * Same-URL web source nodes are unique per goal: the graph allows one upstream parent, so
     * two documents citing the same URL previously created two duplicate file nodes. Reuse the
     * existing file node instead (link it under the requested parent only when still detached).
     */
    const baseState = state()
    const dataRec = asRecord(payload.data)
    const fileUrl = asText(dataRec.url).trim()
    if (kind === 'file' && dataRec.fileKind === 'web' && /^https?:\/\//i.test(fileUrl)) {
      const existing = Object.values(baseState.nodes).find((n) => {
        if (n.kind !== 'file' || n.goalId !== goalId) return false
        const d = asRecord(n.data)
        return d.fileKind === 'web' && asText(d.url).trim() === fileUrl
      })
      if (existing) {
        const existingBlocked = writeBlocked(host, existing)
        if (existingBlocked) return { ok: false, code: 'NODE_CLAIMED', error: existingBlocked }
        let nextState = baseState
        let linkedToRequestedParent = false
        if (requestedParentId && isDetached(baseState, existing.id)) {
          const linkRes = linkNodes(baseState, requestedParentId, existing.id)
          if (linkRes.ok) {
            nextState = linkRes.state
            linkedToRequestedParent = true
            host.commit(nextState)
          }
        }
        const existingParents = parentsOf(nextState, existing.id)
        const existingParentTitle = existingParents[0] ? nextState.nodes[existingParents[0]]?.title : undefined
        return {
          ok: true,
          id: existing.id,
          reused: true,
          node: {
            id: existing.id,
            kind: existing.kind,
            title: existing.title,
            goalId: existing.goalId,
            ...(existing.tags?.length ? { tags: existing.tags } : {}),
          },
          placement: existingParents.length ? 'attached' : 'goal-top-level',
          parentIds: existingParents,
          ...(existingParentTitle ? { existingParentTitle } : {}),
          detached: isDetached(nextState, existing.id),
          ...(linkedToRequestedParent ? { linkedToRequestedParent: true } : {}),
          note:
            'Reused the existing file node with the same URL in this goal; no duplicate created.' +
            (linkedToRequestedParent
              ? ' Linked it under the requested parent.'
              : existingParents.length && requestedParentId && !existingParents.includes(requestedParentId)
                ? ` It already has a parent (${existingParentTitle ? `「${existingParentTitle}」 ` : ''}each node has one upstream); reference this node id (unyra:nodes/${existing.id}) in the body instead of creating another.`
                : ' Reference this node id instead of creating another.'),
          rootPolicy: 'goal-workspace: no auto root',
        }
      }
    }
    const res = createNode(baseState, {
      kind,
      title,
      goalId,
      ...(tags.length ? { tags } : {}),
      data: payload.data,
      ...(requestedParentId ? { parentId: requestedParentId } : {}),
    })
    if (!res.ok) return { ok: false, error: res.error }
    const actor = actorOf(host)
    let nextState = res.state
    if (actor) {
      const claimed = claimNodeInSlice(nextState, res.node.id, actor)
      if (claimed.ok) nextState = claimed.state
    }
    host.commit(nextState)
    if (!writeLanded(host, res.node)) return lostWriteReceipt(res.node.id)
    return {
      ok: true,
      persisted: true,
      id: res.node.id,
      /*
       * Creating claims it. Say so in the receipt: without the hint the claim only surfaces as a
       * late forced wake-up ("node X is still claimed by you") after the work thinks it is done —
       * one wake per leftover node, which is what happened when a route doc plus its source files
       * were created and only the main doc was released.
       */
      ...(actor
        ? {
            claimedBy: actor.id,
            mustRelease: true,
            releaseHint:
              'Creating a node claims it for you: call api.node.release("' +
              res.node.id +
              '") before you finish (every created node — doc, file, group — needs its own release; an unreleased node force-wakes you later).',
          }
        : {}),
      node: {
        id: res.node.id,
        kind: res.node.kind,
        title: res.node.title,
        goalId: res.node.goalId,
        ...(res.node.tags?.length ? { tags: res.node.tags } : {}),
      },
      placement: parentsOf(res.state, res.node.id).length ? 'attached' : 'goal-top-level',
      parentIds: parentsOf(res.state, res.node.id),
      detached: isDetached(res.state, res.node.id),
      rootPolicy: 'goal-workspace: no auto root',
      ...(res.diagnostics ? { diagnostics: res.diagnostics } : {}),
      ...(res.diagnostics?.length ? { warnings: res.diagnostics } : {}),
    }
  }, log)

  wrapApi(api, 'node.createMany', (args) => {
    const first = args[0]
    const input = Array.isArray(first) ? { items: first } : asRecord(first)
    const rawItems = Array.isArray(input.items) ? input.items : []
    if (!rawItems.length) {
      return { ok: false, error: 'node.createMany needs items: [{ kind, title, data?, parentId?, ref?, tags?, goalId? }] (1-20 items)' }
    }
    if (rawItems.length > 20) return { ok: false, error: 'node.createMany allows at most 20 items per call' }
    let working = state()
    const actor = actorOf(host)
    const refs = new Map<string, string>()
    const records: Array<{ id: string; node?: NodeRecord; reused?: boolean }> = []
    const created: Array<Record<string, unknown>> = []
    const failed: Array<{ index: number; title?: string; error: string }> = []
    for (let i = 0; i < rawItems.length; i++) {
      try {
        const item = asRecord(rawItems[i])
        const kind = typeof item.kind === 'string' ? kindOf(item.kind) : null
        if (!kind) {
          failed.push({ index: i, error: 'kind must be one of: ' + ALL_NODE_KINDS.join(' / ') })
          continue
        }
        if (kind === 'superdoc' || kind === 'classroom' || kind === 'exam') {
          failed.push({
            index: i,
            error:
              kind === 'exam'
                ? 'exams are created via api.exam.create({ title, kind, level, minutes, questions })'
                : 'superdoc / classroom are file nodes with data.viewer; create the file first then node.create({ kind:"file", ... })',
          })
          continue
        }
        const reason = host.guard?.('create', kind, item)
        if (reason) {
          failed.push({ index: i, error: reason })
          continue
        }
        const rawParent = typeof item.parentId === 'string' ? item.parentId : ''
        const parentId = rawParent && refs.has(rawParent) ? refs.get(rawParent)! : rawParent
        const parentBlocked = parentWriteBlocked(host, working, parentId)
        if (parentBlocked) {
          failed.push({ index: i, title: asText(item.title), error: parentBlocked })
          continue
        }
        const goalId = typeof item.goalId === 'string' && item.goalId.trim() ? item.goalId.trim() : host.goalId()
        if (!goalId) {
          failed.push({ index: i, error: 'No learning goal yet; cannot create a node' })
          continue
        }
        const title = asText(item.title).trim()
        const tags = normalizeTags(item.tags)
        const dataRec = asRecord(item.data)
        const fileUrl = asText(dataRec.url).trim()
        if (kind === 'file' && dataRec.fileKind === 'web' && /^https?:\/\//i.test(fileUrl)) {
          const existing = Object.values(working.nodes).find((n) => {
            if (n.kind !== 'file' || n.goalId !== goalId) return false
            const d = asRecord(n.data)
            return d.fileKind === 'web' && asText(d.url).trim() === fileUrl
          })
          if (existing) {
            let linkedToRequestedParent = false
            if (parentId && isDetached(working, existing.id)) {
              const linkRes = linkNodes(working, parentId, existing.id)
              if (linkRes.ok) {
                working = linkRes.state
                linkedToRequestedParent = true
              }
            }
            const existingParents = parentsOf(working, existing.id)
            const existingParentTitle = existingParents[0] ? working.nodes[existingParents[0]]?.title : undefined
            const ref = typeof item.ref === 'string' && item.ref.trim() ? item.ref.trim() : ''
            if (ref) refs.set(ref, existing.id)
            records.push({ id: existing.id, reused: true })
            created.push({
              index: i,
              id: existing.id,
              kind: existing.kind,
              title: existing.title,
              goalId: existing.goalId,
              reused: true,
              placement: existingParents.length ? 'attached' : 'goal-top-level',
              parentIds: existingParents,
              ...(existingParents.length ? { existingParentId: existingParents[0] } : {}),
              ...(existingParentTitle ? { existingParentTitle } : {}),
              detached: isDetached(working, existing.id),
              ...(linkedToRequestedParent ? { linkedToRequestedParent: true } : {}),
              ...(ref ? { ref } : {}),
              note:
                'Reused the existing file node with the same URL in this goal; no duplicate created.' +
                (linkedToRequestedParent
                  ? ' Linked it under the requested parent.'
                  : existingParents.length && parentId && !existingParents.includes(parentId)
                    ? ` It already has a parent (${existingParentTitle ? `「${existingParentTitle}」 ` : ''}each node has one upstream); reference this node id (unyra:nodes/${existing.id}) in the body instead of creating another.`
                    : ' Reference this node id instead of creating another.'),
            })
            continue
          }
        }
        const res = createNode(working, {
          kind,
          title,
          goalId,
          ...(tags.length ? { tags } : {}),
          data: item.data,
          ...(parentId ? { parentId } : {}),
        })
        if (!res.ok) {
          failed.push({ index: i, title, error: res.error ?? 'create failed' })
          continue
        }
        working = res.state
        if (actor) {
          const claimed = claimNodeInSlice(working, res.node.id, actor)
          if (claimed.ok) working = claimed.state
        }
        const ref = typeof item.ref === 'string' && item.ref.trim() ? item.ref.trim() : ''
        if (ref) refs.set(ref, res.node.id)
        records.push({ id: res.node.id, node: res.node })
        created.push({
          index: i,
          id: res.node.id,
          kind: res.node.kind,
          title: res.node.title,
          goalId: res.node.goalId,
          ...(tags.length ? { tags } : {}),
          ...(ref ? { ref } : {}),
          ...(res.diagnostics?.length ? { warnings: res.diagnostics } : {}),
        })
      } catch (err) {
        failed.push({ index: i, error: err instanceof Error ? err.message : String(err) })
      }
    }
    if (records.length) host.commit(working)
    const lost: string[] = []
    for (const rec of records) {
      if (rec.node && !writeLanded(host, rec.node)) lost.push(rec.id)
      else if (!host.slice().nodes[rec.id]) lost.push(rec.id)
    }
    if (lost.length) {
      return {
        ok: false,
        code: 'NODE_WRITE_LOST',
        persisted: false,
        lostIds: lost,
        created: created.filter((c) => !lost.includes(String(c.id))),
        ids: created.filter((c) => !lost.includes(String(c.id))).map((c) => String(c.id)),
        failed,
        error:
          'node.createMany committed but ' +
          lost.length +
          ' node(s) did not persist after read-back; call api.node.list() to inspect live state before retrying missing ids only.',
      }
    }
    return {
      ok: failed.length === 0,
      ...(records.length ? { persisted: true } : {}),
      count: created.length,
      // Flat id list: `const [a, b] = await node.createMany(...)` is not iterable and threw a TypeError in a real run; ids/ nodes are the documented shape.
      ids: created.map((c) => String(c.id)),
      nodes: created,
      ...(actor && created.length
        ? {
            claimedBy: actor.id,
            mustRelease: true,
            releaseHint:
              'Every node created here is claimed by you: api.node.release each id (doc, file, group, sources) before you finish; an unreleased node force-wakes you later.',
          }
        : {}),
      ...(failed.length ? { partial: created.length > 0, failed } : {}),
      ...(failed.length && !created.length ? { error: failed[0].error } : {}),
    }
  }, log)

  wrapApi(api, 'node.update', (args) => {
    const id = asText(args[0]).trim()
    if (!id) return { ok: false, error: 'node.update needs a node id' }
    const s = state()
    const node = s.nodes[id]
    if (!node) return { ok: false, error: 'No node with id "' + id + '" (it may have just been deleted)' }
    const locked = writeBlocked(host, node)
    if (locked) return { ok: false, code: 'NODE_CLAIMED', claimedBy: claimViewOf(node.claim), error: locked }
    const patch = asRecord(args[1])
    const reason = host.guard?.('update', node.kind, patch)
    if (reason) return { ok: false, error: reason }
    const known = host.knownResourceIds?.()
    const res = updateNode(s, id, {
      ...(typeof patch.title === 'string' ? { title: patch.title } : {}),
      ...(patch.tags !== undefined ? { tags: normalizeTags(patch.tags) } : {}),
      ...(patch.data !== undefined ? { data: patch.data } : {}),
    }, known ? { knownResourceIds: known } : undefined)
    if (!res.ok) return { ok: false, error: res.error }
    host.commit(res.state)
    if (!writeLanded(host, res.node)) return lostWriteReceipt(id)
    host.afterEdit?.(id, node.kind)
    return {
      ok: true,
      persisted: true,
      node: {
        id: res.node.id,
        kind: res.node.kind,
        title: res.node.title,
        goalId: res.node.goalId,
        ...(res.node.tags?.length ? { tags: res.node.tags } : {}),
      },
      ...(res.diagnostics ? { diagnostics: res.diagnostics } : {}),
      ...(res.diagnostics?.length ? { warnings: res.diagnostics } : {}),
    }
  }, log)

  wrapApi(api, 'node.edit', (args) => {
    const id = asText(args[0]).trim()
    if (!id) return { ok: false, error: 'node.edit needs a doc node id' }
    const s = state()
    const node = s.nodes[id]
    if (!node) return { ok: false, error: 'No node with id "' + id + '" (it may have just been deleted)' }
    if (node.kind !== 'doc') return { ok: false, error: 'node.edit only supports doc nodes; use node.update for other types' }
    const locked = writeBlocked(host, node)
    if (locked) return { ok: false, code: 'NODE_CLAIMED', claimedBy: claimViewOf(node.claim), error: locked }
    const input = asRecord(args[1])
    const current = (node.data as { teaching?: unknown }).teaching
    const teaching = typeof current === 'string' ? current : ''
    const applied = applyTeachingEdit(teaching, input)
    if (!applied.ok) return applied
    const reason = host.guard?.('update', node.kind, { data: { teaching: applied.teaching } })
    if (reason) return { ok: false, error: reason }
    const known = host.knownResourceIds?.()
    const res = updateNode(s, id, { data: { teaching: applied.teaching } }, known ? { knownResourceIds: known } : undefined)
    if (!res.ok) return { ok: false, error: res.error }
    host.commit(res.state)
    if (!writeLanded(host, res.node)) return lostWriteReceipt(id)
    host.afterEdit?.(id, node.kind)
    return {
      ok: true,
      persisted: true,
      id,
      replaced: applied.replaced,
      teachingLength: applied.teaching.length,
      ...(res.diagnostics ? { diagnostics: res.diagnostics } : {}),
      ...(res.diagnostics?.length ? { warnings: res.diagnostics } : {}),
    }
  }, log)

  wrapApi(api, 'node.delete', (args) => {
    const id = asText(args[0]).trim()
    if (!id) return { ok: false, error: 'node.delete needs a node id' }
    const s = state()
    const node = s.nodes[id]
    if (!node) return { ok: false, error: 'No node with id "' + id + '"' }
    const locked = writeBlocked(host, node)
    if (locked) return { ok: false, code: 'NODE_CLAIMED', claimedBy: claimViewOf(node.claim), error: locked }
    const reason = host.guard?.('delete', node.kind, null)
    if (reason) return { ok: false, error: reason }
    const kids = childrenOf(s, id)
    const res = deleteNode(s, id)
    if (!res.ok) return { ok: false, error: res.error }
    host.commit(res.state)
    // Purge real files only after the graph is cleaned up; purgeFile rejects itself when the same URL is still referenced by another file
    if (node.kind === 'file') host.purgeFile(node as NodeRecord<'file'>)
    const detachedChildIds = kids.filter((kid) => isDetached(res.state, kid))
    return { ok: true, deletedId: id, detachedChildIds }
  }, log)

  wrapApi(api, 'node.link', (args) => {
    const fromId = asText(args[0]).trim()
    const toId = asText(args[1]).trim()
    if (!fromId || !toId) return { ok: false, error: 'node.link needs two node ids: node.link(upstreamId, downstreamId)' }
    const s = state()
    for (const id of [fromId, toId]) {
      const target = s.nodes[id]
      if (!target) return { ok: false, error: `No node with id "${id}"` }
      const locked = writeBlocked(host, target)
      if (locked) return { ok: false, code: 'NODE_CLAIMED', claimedBy: claimViewOf(target.claim), error: locked }
    }
    const reason = host.guard?.('update', s.nodes[fromId]?.kind ?? 'doc', { fromId, toId })
    if (reason) return { ok: false, error: reason }
    const res = linkNodes(s, fromId, toId)
    if (!res.ok) return { ok: false, error: res.error }
    host.commit(res.state)
    return { ok: true }
  }, log)

  wrapApi(api, 'node.unlink', (args) => {
    const fromId = asText(args[0]).trim()
    const toId = asText(args[1]).trim()
    if (!fromId || !toId) return { ok: false, error: 'node.unlink needs two node ids: node.unlink(upstreamId, downstreamId)' }
    const unlinkState = state()
    for (const id of [fromId, toId]) {
      const target = unlinkState.nodes[id]
      if (!target) return { ok: false, error: `No node with id "${id}"` }
      const locked = writeBlocked(host, target)
      if (locked) return { ok: false, code: 'NODE_CLAIMED', claimedBy: claimViewOf(target.claim), error: locked }
    }
    host.commit(unlinkNodes(unlinkState, fromId, toId))
    return { ok: true }
  }, log)

  wrapApi(api, 'node.groupAdd', (args) => {
    const groupId = asText(args[0]).trim()
    const memberId = asText(args[1]).trim()
    if (!groupId || !memberId) return { ok: false, error: 'node.groupAdd needs two node ids: node.groupAdd(groupId, siblingId)' }
    const s = state()
    const group = s.nodes[groupId]
    if (!group) return { ok: false, error: `No group node with id "${groupId}"` }
    const locked = writeBlocked(host, group)
    if (locked) return { ok: false, code: 'NODE_CLAIMED', claimedBy: claimViewOf(group.claim), error: locked }
    const reason = group ? host.guard?.('update', group.kind, { memberId }) : null
    if (reason) return { ok: false, error: reason }
    const res = addGroupMember(s, groupId, memberId)
    if (!res.ok) return { ok: false, error: res.error }
    host.commit(res.state)
    return { ok: true, groupId, memberId }
  }, log)

  wrapApi(api, 'node.groupRemove', (args) => {
    const groupId = asText(args[0]).trim()
    const memberId = asText(args[1]).trim()
    if (!groupId || !memberId) return { ok: false, error: 'node.groupRemove needs two node ids: node.groupRemove(groupId, siblingId)' }
    const s = state()
    const group = s.nodes[groupId]
    if (!group) return { ok: false, error: `No group node with id "${groupId}"` }
    const locked = writeBlocked(host, group)
    if (locked) return { ok: false, code: 'NODE_CLAIMED', claimedBy: claimViewOf(group.claim), error: locked }
    const reason = group ? host.guard?.('update', group.kind, { memberId }) : null
    if (reason) return { ok: false, error: reason }
    const res = removeGroupMember(s, groupId, memberId)
    if (!res.ok) return { ok: false, error: res.error }
    host.commit(res.state)
    return { ok: true, groupId, memberId }
  }, log)

  wrapApi(api, 'node.claim', (args) => {
    const id = asText(args[0]).trim()
    if (!id) return { ok: false, error: 'node.claim needs a node id' }
    const actor = actorOf(host)
    if (!actor) {
      return { ok: false, error: 'This host has no agent identity, so it cannot claim nodes; only an agent turn can claim.' }
    }
    const r = claimNodeInSlice(state(), id, actor)
    if (!r.ok) return { ok: false, code: 'NODE_CLAIMED', claimedBy: claimViewOf(r.claimedBy, actor), error: r.error }
    host.commit(r.state)
    const live = state().nodes[id]
    return {
      ok: true,
      id,
      claim: claimViewOf(live?.claim ?? r.claim, actor),
      note: 'Claimed for editing. Release it with api.node.release(id) when the write is finished; other agents cannot read or write this node until then.',
    }
  }, log)

  wrapApi(api, 'node.release', (args) => {
    const first = args[0]
    const raw = Array.isArray(first)
      ? first
      : Array.isArray((first as Record<string, unknown> | null)?.ids)
        ? ((first as Record<string, unknown>).ids as unknown[])
        : [first]
    const ids = raw.map((v) => asText(v).trim()).filter(Boolean)
    if (!ids.length) return { ok: false, error: 'node.release needs a node id, or an array of ids' }
    const actor = actorOf(host)
    if (!actor) {
      return { ok: false, error: 'This host has no agent identity, so it cannot release claims.' }
    }
    let working = state()
    const released: string[] = []
    const failed: Array<{ id: string; error: string; claimedBy?: unknown }> = []
    for (const id of ids) {
      if (!working.nodes[id]) {
        failed.push({ id, error: 'No node with id "' + id + '" (it may have just been deleted)' })
        continue
      }
      const r = releaseNodeInSlice(working, id, actor)
      if (!r.ok) {
        failed.push({ id, error: r.error, ...(r.claimedBy ? { claimedBy: claimViewOf(r.claimedBy, actor) } : {}) })
        continue
      }
      working = r.state
      released.push(id)
    }
    if (released.length) host.commit(working)
    // One id keeps the original single-node receipt; a batch answers with the same fields plus the full list.
    if (ids.length === 1) {
      const only = failed[0]
      if (only) return { ok: false, code: 'NODE_CLAIMED', claimedBy: only.claimedBy, error: only.error }
      return { ok: true, id: ids[0], released: true }
    }
    return {
      ok: failed.length === 0,
      released,
      releasedCount: released.length,
      ...(failed.length ? { failed } : {}),
    }
  }, log)

  wrapApi(api, 'node.help', (args) => {
    const raw = asText(args[0]).trim()
    if (!raw) {
      return {
        ok: true,
        kinds: ALL_NODE_KINDS.map((k) => ({ kind: k, label: kindLabel(k), summary: NODE_KIND_REGISTRY[k].agentDoc.summary })),
        usage: 'node.help(kind) shows fields and generic topology rules for one type; api.node.list({ kind }) lists only that type; api.node.search(pattern) regex-searches title / body / tags. Claim before writing: node.claim(id) -> write -> node.release(id). A node claimed by another agent cannot be read or written; ask that agent in private chat first. A system-dispatched node carries claimMode:"system" and claimedByCurrentWork:true — write directly and release when done.',
      }
    }
    const kind = kindOf(raw)
    if (!kind) return { ok: false, error: 'No type "' + raw + '". Available: ' + ALL_NODE_KINDS.join(' / ') }
    return { ok: true, ...helpText(kind) }
  }, log)
}




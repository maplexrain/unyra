/**
 * Mapping from delivery tally to chip payload.
 *
 * Its own file: the delivery component only draws the UI; the mapping itself must be reusable
 * directly by the side pane and tests. Putting it in the component file would trigger the Fast
 * Refresh rule 'component files must not export plain functions'.
 */
import type { DeliveryFile } from '../../../agent/delivery'
import type { ChipPayload } from '../../../lib/chipSyntax'
import type { LearnStore } from '../../../learn/types'
import type { NodeRecord } from '../../../learn/v4/types'
import { nodePathOf } from '../../../learn/paths'
import { getNode, getParent } from '../../../learn/v4/selectors'
import { chipResolveProblem, wsChipUserRel } from '../../../learn/chipRef'
import { wsRefOfRel } from '../../../learn/workspace'
import { goalDir } from '../../../learn/v4/paths'
import { localPathOfFileNode } from '../../../learn/fileNodeCopy'
import { liveLearnStore } from '../../../learn/store/live'
import { userAbsPath } from '../../../lib/storage'
import { resolveAliasUserRel } from '../../../learn/pathAliases'

const DOC_KIND_SUFFIX = /\/(教学|讲义|笔记|大纲|试卷|考试|试卷记录|作答记录)$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Both superdoc shapes are recognized: the old node `kind:'superdoc'`, and the new shape — the
 * `.html` file node in files (`kind:'file'` + `data.viewer === 'superdoc'`).
 * Recognizing only the old shape, a superdoc whose delivery writes its own uuid would fall all
 * the way to 'plain node document', opening to a blank teaching doc — 'delivered but cannot
 * open'.
 */
function superDocOf(path: string): NodeRecord | null {
  const p = path.replace(/\\/g, '/').trim()
  if (!UUID_RE.test(p)) return null
  const store = liveLearnStore()
  if (!store) return null
  const rec = getNode(store, p)
  if (!rec) return null
  if (rec.kind === 'superdoc') return rec
  if (rec.kind === 'file' && (rec as NodeRecord<'file'>).data.viewer === 'superdoc') return rec
  return null
}

/**
 * Superdoc → chip payload. nodeId goes to the **host** (older convention; host + name can still
 * be found by name); if the host is not found, to the superdoc itself — the opener recognizes
 * the node's own shape (learn/nodeTab), still opens.
 */
function superChipOf(rec: NodeRecord, goalId?: string): ChipPayload {
  const store = liveLearnStore()
  const host = store ? getParent(store, rec.id) : undefined
  return {
    type: 'super',
    nodeId: host?.id ?? rec.id,
    name: rec.title,
    goalId: rec.goalId || goalId,
  }
}

/**
 * Which superdoc file card an absolute path lands on (plain file if none).
 *
 * A relative `@files/name.html` can point to different copies without a target limit, so the
 * goalId carried in the delivery tally is recognized first; cross-goal guessing only on a
 * unique hit.
 */
function superFileNodeAtPath(
  store: LearnStore,
  abs: string,
  goalId?: string,
): NodeRecord<'file'> | undefined {
  const key = abs.replace(/\\/g, '/')
  const hits = Object.values(store.nodes).filter((n): n is NodeRecord<'file'> => {
    if (n.kind !== 'file') return false
    const file = n as NodeRecord<'file'>
    if (file.data.viewer !== 'superdoc') return false
    return localPathOfFileNode(store, file)?.replace(/\\/g, '/') === key
  })
  return hits.find((n) => n.goalId === goalId) ?? (hits.length === 1 ? hits[0] : undefined)
}

function normPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
}

/**
 * 'Data tree path' in the delivery tally → real node.
 *
 * The tally does not guarantee a nodeId; the path is usually a title chain produced by
 * nodePathOf (e.g. 'goal/node/outline'). Match the full title path exactly first, then fall
 * back by type suffix; `/outline` must not be chopped off right away — the node itself may be
 * called 'outline', and chopping would shift the outline to the parent document.
 */
function nodeByTitlePath(store: LearnStore, path: string, goalId?: string): NodeRecord | null {
  const want = normPath(path)
  if (!want) return null
  const all = Object.values(store.nodes)
  const ordered = goalId
    ? [...all.filter((n) => n.goalId === goalId), ...all.filter((n) => n.goalId !== goalId)]
    : all
  let suffixMatch: { node: NodeRecord; full: string } | null = null
  for (const node of ordered) {
    if (!node.goalId) continue
    const full = normPath(nodePathOf(store, node.goalId, node.id))
    if (full === want) return node
    // The tally may omit the goal root and middle layers (e.g. 'outline/stage 0/…'); fall back by title-path suffix
    if (full.endsWith('/' + want) && (!suffixMatch || full.length < suffixMatch.full.length)) {
      suffixMatch = { node, full }
    }
  }
  return suffixMatch?.node ?? null
}

/**
 * Restore one delivery tally into an openable chip payload.
 *
 * The side pane and tab paths share this one mapping: with a chat side pane, open into it;
 * without a side-pane host (e.g. standalone document workspace), still go through the original
 * tab / local file opener.
 */
export function deliveryChipOf(file: DeliveryFile, fallbackGoalId?: string): ChipPayload | null {
  const p = file.path.replace(/\\/g, '/').trim()
  if (!p) return null
  const goalId = file.goalId || fallbackGoalId

  // Superdoc: the tally stores its uuid, look it up by uuid (both shapes recognized)
  const superDoc = superDocOf(p)
  if (superDoc) return superChipOf(superDoc, goalId)

  // 1. Absolute disk path: the side pane reads the file; without a side pane it still goes to the local file opener
  const isAbs = /^[a-zA-Z]:[/\\]|^[/\\]{2}|^\//.test(p)
  if (isAbs) {
    return { type: 'local', path: p, title: file.note || p.split('/').pop() }
  }

  // 1b. Relative alias: @files/… is a real file in the goal file area; @workspace/… attaches to the delivery node's own workspace
  if (p.startsWith('@')) {
    const rel = resolveAliasUserRel(p, { goalId, nodeId: file.nodeId ?? null })
    if (rel) {
      const last = p.split('/').pop() ?? ''
      if (/^@files\//i.test(p) || /^@goal\//i.test(p)) {
        const abs = userAbsPath(rel)
        if (abs) {
          /*
           * The delivery may write the superdoc's **source file** (`@files/x.html`) rather than its uuid:
           * if this path recognizes which file card it is, open the viewer — laying an interactive HTML
           * out in the text editor shows the user a pile of source code, and 'cannot open' feels as bad
           * as opening the wrong tab.
           */
          const store = liveLearnStore()
          const owner = store ? superFileNodeAtPath(store, abs, goalId) : undefined
          if (owner) return superChipOf(owner, goalId)
          return { type: 'local', path: abs, title: file.note || last }
        }
      }
      return { type: 'ws', path: p, goalId, nodeId: file.nodeId, title: file.note || last }
    }
  }

  // 2. Data tree node: the tally often records only the title chain (no nodeId); resolve by the real node first,
  //    so a same-named node is not chopped as a type suffix, and the superdoc can still find its host.
  const store = liveLearnStore()
  const node = store ? nodeByTitlePath(store, p, goalId) : null
  if (node) {
    if (node.kind === 'doc') return { type: 'doc', nodeId: node.id, path: p, goalId: node.goalId || goalId }
    if (node.kind === 'superdoc' || (node.kind === 'file' && (node as NodeRecord<'file'>).data.viewer === 'superdoc')) {
      return superChipOf(node, goalId)
    }
    if (node.kind === 'exam') return { type: 'attempt', path: p, goalId: node.goalId || goalId }
  }

  // 3. Paper / exam record
  const isExam = /\/(试卷|考试|试卷记录|作答记录)$/.test(p)
  if (isExam) {
    return { type: 'attempt', path: p.replace(DOC_KIND_SUFFIX, ''), goalId }
  }

  // 4. Workspace file (code project, resources, config files, etc.)
  const last = p.split('/').pop() ?? ''
  const extMatch = last.match(/\.([a-z0-9]{1,8})$/i)
  const ext = extMatch ? extMatch[1].toLowerCase() : ''
  const isWorkspace = /(^|\/)workspace(\/|$)/i.test(p) || (ext !== '' && ext !== 'md')

  if (isWorkspace) {
    return {
      type: 'ws',
      path: p,
      goalId,
      nodeId: file.nodeId,
      title: file.note || last,
    }
  }

  // 5. Plain node document: strip a `.md` suffix or /teaching type word the model may have appended
  if (file.nodeId) {
    return { type: 'doc', nodeId: file.nodeId, path: p, goalId }
  }

  const cleanDocPath = p.replace(/\.md$/i, '').replace(DOC_KIND_SUFFIX, '').trim()
  return { type: 'doc', path: cleanDocPath, goalId }
}

/**
 * Judgment result for whether a delivery **can be opened**.
 *
 * The component no longer 'draws a button first and finds it unclickable later': locate once
 * before render; if not found / target deleted, degrade straight to plain text (see
 * DeliveryBlock). This also gives the disk landing point (local / ws), so the component can add
 * one more **existence recheck** — a node index still present while the disk file was deleted
 * is detectable only by that check.
 */
export interface DeliveryTarget {
  payload: ChipPayload | null
  /** Reason it cannot open; null means clickable */
  problem: string | null
  /** Disk landing point (local / ws only): the component runs one files.stat on it */
  absPath: string | null
}

/**
 * Delivery row → interactability judgment.
 *
 * `problem` shares source with `chipResolveProblem` (the same rules chip.build / chip.check
 * use): if that side says it can be located, the opener on click can open it. If not located,
 * return a human-readable line for the tooltip; the component swaps the button for plain text
 * accordingly — no more delivery rows that 'click and nothing happens'.
 */
export function deliveryTargetOf(file: DeliveryFile, fallbackGoalId?: string): DeliveryTarget {
  const payload = deliveryChipOf(file, fallbackGoalId)
  if (!payload) return { payload: null, problem: '这条交付定位不到（路径为空，或宿主节点已删）', absPath: null }

  const store = liveLearnStore()
  const problem = store ? chipResolveProblem(store, payload) : null

  // Disk landing point: local files use the absolute path directly; workspace files first convert to 'relative to current user', then compose the absolute path
  let absPath: string | null = null
  if (payload.type === 'local') {
    absPath = payload.path ?? null
  } else if (payload.type === 'ws' && payload.path && !payload.dir && store) {
    const rel = wsChipUserRel(store, payload.path, payload.goalId || fallbackGoalId, payload.nodeId)
    absPath = rel ? userAbsPath(rel) : null
  }

  return { payload, problem, absPath }
}

/**
 * The several places on disk a workspace delivery **may land in** (relative to current user, by
 * priority).
 *
 * Why more than one: a `workspace/file.ext` writing has no unique interpretation —
 * ① the tally contract definition is 'the goal root node's workspace'
 *    `goals/{goal}/workspaces/{root node}/…`;
 * ② but what the agent actually writes through goes via `files.*` and `browser.saveTo`, which
 *    translate the relative path straight to `users/{uid}/…`, so the same `workspace/x.md`
 *    lands at `users/{uid}/workspace/x.md`;
 * ③ there is also the goal-level flat directory composed from the `workspace` row of
 *    `api.pathlist`, `goals/{goal}/workspaces/x.md`.
 * All three have really existed (the four browser test artifacts on 2026-12-04 were all ②).
 * No choice is made here: list all and let the disk recheck pick — however the write-side
 * definition converges later, this layer will not get it wrong again.
 */
function workspaceRels(store: LearnStore | null, raw: string, goalId?: string, nodeId?: string): string[] {
  const p = normPath(raw)
  const out: string[] = []
  const push = (rel: string | null | undefined) => {
    if (!rel) return
    const v = normPath(rel)
    if (v && !out.includes(v)) out.push(v)
  }
  // ① Contract definition (goal root / referred node's workspace)
  if (store) push(wsChipUserRel(store, p, goalId, nodeId))
  // ② Real write-side landing: translated straight relative to current user
  push(p)
  // ③ Goal-level workspaces flat directory
  if (goalId) {
    const rest = p.replace(/^workspace\//i, '')
    if (rest !== p) push(`${goalDir(goalId)}/workspaces/${rest}`)
  }
  return out
}

/**
 * Delivery row → **ordered candidates** (first is the contract definition, the rest are
 * fallback landing points).
 *
 * The component asks the disk in order; the first that really exists is what the user opens.
 * Non-workspace deliveries (node document, superdoc, external absolute path, paper) naturally
 * have one entry, returned verbatim. So 'whether the pointer is right' no longer relies on
 * guessing: the disk decides.
 */
export function deliveryTargetsOf(file: DeliveryFile, fallbackGoalId?: string): DeliveryTarget[] {
  const single = deliveryTargetOf(file, fallbackGoalId)
  if (single.payload?.type !== 'ws' || single.payload.dir) return [single]

  const store = liveLearnStore()
  const goalId = single.payload.goalId || fallbackGoalId
  const raw = file.path
  const last = normPath(raw).split('/').pop() ?? ''
  const title = file.note || last

  return workspaceRels(store, raw, goalId, file.nodeId).map((rel, i): DeliveryTarget => {
    const absPath = userAbsPath(rel)
    // The first is the contract definition: the path goes back verbatim (wsChipUserRel is deterministic, recomputation always returns to this rel),
    // so opening goes through the ws tab, landing in the workspace tree of the explorer.
    if (i === 0 && store) {
      const payload: ChipPayload = {
        type: 'ws',
        path: raw,
        ...(goalId ? { goalId } : {}),
        ...(file.nodeId ? { nodeId: file.nodeId } : {}),
        title,
      }
      return { payload, problem: chipResolveProblem(store, payload), absPath }
    }
    // Fallback landing point: only if it really lands in some node's workspace does it get the ws tab; everything else opens as a local file
    const insideNode = store ? wsRefOfRel(store, rel) : null
    if (store && insideNode) {
      const payload: ChipPayload = { type: 'ws', path: rel, ...(goalId ? { goalId } : {}), title }
      return { payload, problem: chipResolveProblem(store, payload), absPath }
    }
    return absPath
      ? { payload: { type: 'local', path: absPath, title }, problem: null, absPath }
      : { payload: null, problem: '这条交付定位不到（工作区路径解析不出磁盘位置）', absPath: null }
  })
}

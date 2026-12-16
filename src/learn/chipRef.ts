/**
 * What this file does: restores a chip reference (the #[{…}] payload) into an openable **tab
 * identity** (TabRef).
 *
 * A chip written by the tutor in a deliverable carries only what the model naturally knows
 * (path, name, exam id); opening it requires a lookup against the data tree — the path is a
 * product of nodeDocPath, and this reverse lookup does that: trust the nodeId brought by the
 * chip first (host-dragged chips carry it; reuse the path directly if it matches); if absent or
 * unmatched, walk all nodes and compare paths.
 * The exam original has no tab shape (it is the "start exam" entry, not a document); this
 * returns null and the opener routes it to the exam window.
 */

import type { ChipPayload } from '../lib/chipSyntax'

import { nodeFilePath, DOCS_DIR, WORKSPACE_DIR, GOALS_DIR } from './v4/paths'
import { nodePathOf } from './paths'
import { nodeById, nodesOf, normalizeKey, prereqIds, notesOf } from './v4/view'
import { getNode, getNodesByKind, getSuperdocsOfDoc } from './v4/selectors'
import { getNodeOfKind } from './v4/selectors'
import { attemptNodeId } from './v4/attemptNodes'
import { localPathOfFileNode } from './fileNodeCopy'
import { tabRefForNode } from './nodeTab'
import { toExam } from './v4/examOps'
import { newWebKey } from './tabs'
import { wsJoin, wsRefOfRel, wsRelOf } from './workspace'
import { resolveAliasUserRel } from './pathAliases'
import type { KnowledgeNode, LearnStore, TabRef } from './types'
import type { Exam, ExamAttempt } from './exam'

/** Normalize an external path: backslashes → slashes, strip a leading ./ (the tutor and file manager write them inconsistently) */
function normPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '')
}

/**
 * ws chip path → a disk path relative to the current user; both notations are accepted so
 * the landing point is the same file:
 * - Host-dragged: already a disk path (`docs/…/workspace/…`), passed through as-is;
 * - Tutor-written: the workspace API's "node path + file segment" notation (see wsChipRel),
 *   looked up against the data tree on the spot.
 * Returns null if it cannot be resolved (the clicker gets a "the referenced thing is gone" message).
 */
export function wsChipUserRel(store: LearnStore, raw: string, goalId?: string, nodeId?: string): string | null {
  const p = normPath(raw)
  if (!p) return null
  if (p.startsWith('@')) {
    return resolveAliasUserRel(p, { goalId: goalId ?? store.activeGoalId, nodeId: nodeId ?? null })
  }
  if (p.startsWith(DOCS_DIR + '/') || p.startsWith(GOALS_DIR + '/')) return p
  return wsChipRel(store, p, goalId)
}

/**
 * Tutor-written ws chip path → a disk path relative to the current user.
 *
 * The path convention in the workspace API the tutor has is "node path + file segment"
 * (`极限/数据/实验.csv`, `#节点id/报告.md`, often prefixed with the goal root title) — this is
 * the label in its receipt; it has no access to a `docs/…/workspace/…` disk path. Here we look
 * up and convert against the data tree: the node chain walks **strictly** by key/id, and
 * whatever remains at the end is treated as the file segment (same rule as resolveWs in
 * ops/workspace; there is no "current node" to anchor to — the chip is only interpreted on
 * click, so it must be self-contained). Returns null if unresolved.
 */
function wsChipRel(store: LearnStore, raw: string, goalId?: string): string | null {
  const segments = raw.split('/').map((s) => s.trim()).filter(Boolean)
  if (!segments.length) return null
  let cursor: KnowledgeNode | undefined
  let i = 0
  const first = segments[0]

  const targetGoal = (goalId ? store.goals.find((g) => g.id === goalId) : null)
    ?? (store.activeGoalId ? store.goals.find((g) => g.id === store.activeGoalId) : null)
  const defaultRoot = targetGoal
    ? nodesOf(store).find((n) => n.goalId === targetGoal.id)
    : nodesOf(store)[0]

  if (first.startsWith('#')) {
    cursor = nodesOf(store).find((n) => n.id === first.slice(1).trim())
    i = 1
  } else if (first === WORKSPACE_DIR) {
    // Tolerate hand-written paths starting with workspace/...: anchor at the goal's root node
    cursor = defaultRoot
    if (cursor) i = 1
  } else {
    // First segment: goal root title / goal root id / any node's title or id (the tutor often writes the root title as a prefix)
    const matchedRoot = (defaultRoot && (defaultRoot.key === normalizeKey(first) || defaultRoot.id === first))
      ? defaultRoot
      : store.goals.map((g) => nodeById(store, g.rootNodeId)).find((n): n is KnowledgeNode => !!n && (n.key === normalizeKey(first) || n.id === first))
    cursor = matchedRoot ?? nodesOf(store).find((n) => n.key === normalizeKey(first) || n.id === first)
    if (cursor) i = 1
  }
  if (!cursor) return null
  const nodeGoalId = cursor.goalId
  for (; i < segments.length; i++) {
    const seg = segments[i]
    const cur: KnowledgeNode = cursor
    const child = prereqIds(store, cur.id)
      .map((id) => nodeById(store, id))
      .find((n): n is KnowledgeNode => !!n && n.goalId === nodeGoalId && (n.key === normalizeKey(seg) || n.id === seg))
    if (!child) break
    cursor = child
  }
  const base = wsRelOf(store, cursor.id)
  if (!base) return null
  // Hand-written "node/workspace/file" notation: the workspace segment duplicates the base
  // itself; eat one segment before joining (a node directory cannot have a same-name child
  // node, so this leading word in the file segment can only be it; if a real workspace nests
  // another workspace, writing two layers still reaches it — only the first segment is eaten)
  const rest = segments.slice(i)
  if (rest[0] === WORKSPACE_DIR) rest.shift()
  return wsJoin(base, rest)
}

export function findExamFromChip(store: LearnStore, p: ChipPayload): Exam | undefined {
  const exams = getNodesByKind(store, 'exam').map((r) => toExam(store, r))
  if (p.examId) {
    const found = exams.find((e) => e.id === p.examId)
    if (found) return found
  }
  if (p.attemptId) {
    const found = exams.find((e) => e.attempts.some((a: ExamAttempt) => a.id === p.attemptId))
    if (found) return found
  }
  if (p.nodeId) {
    const found = exams.filter((e) => e.nodeId === p.nodeId).sort((a, b) => b.createdAt - a.createdAt)[0]
    if (found) return found
  }
  if (p.path) {
    const wanted = p.path.replace(/\/(教学|讲义|笔记|大纲|试卷|考试|考试记录|试卷记录)$/, '').replace(/\\/g, '/').trim().replace(/\/+$/, '')
    const targetGoalId = p.goalId || store.activeGoalId
    const candidateNodes = targetGoalId
      ? [
          ...nodesOf(store).filter((n) => n.goalId === targetGoalId),
          ...nodesOf(store).filter((n) => n.goalId !== targetGoalId),
        ]
      : nodesOf(store)
    const targetNode =
      candidateNodes.find((n) => !!n.goalId && nodePathOf(store, n.goalId, n.id).toLowerCase() === wanted.toLowerCase()) ??
      candidateNodes.find((n) => n.title.toLowerCase() === wanted.toLowerCase() || n.key === normalizeKey(wanted)) ??
      candidateNodes.find((n) => wanted.toLowerCase().endsWith(n.title.toLowerCase()))
    if (targetNode) {
      const found = exams.filter((e) => e.nodeId === targetNode.id).sort((a, b) => b.createdAt - a.createdAt)[0]
      if (found) return found
    }
  }
  return undefined
}

export function tabRefFromChip(store: LearnStore, p: ChipPayload): TabRef | null {
  // Web: the URL is the identity; open a fresh tab on the spot (the key is the identity at open time, see learn/tabs)
  if (p.type === 'web') return p.url ? { kind: 'web', url: p.url, key: newWebKey() } : null
  // External file: the path is the identity
  if (p.type === 'local') return p.path ? { kind: 'local', path: p.path } : null
  // Workspace file: both notations accepted (see wsChipUserRel), landing point must be the same file.
  // Landing is an **internal file** tab (ws, attached to the node owning its workspace — routed
  // through the goal's group on open); resolution depends on the suffix (see viewOf in learn/tabs);
  // directories have no tab shape — jump to the owning node.
  if (p.type === 'ws') {
    if (p.dir) return p.nodeId ? { kind: 'teach', nodeId: p.nodeId } : null
    const rel = p.path ? wsChipUserRel(store, p.path, p.goalId, p.nodeId) : null
    return rel ? wsRefOfRel(store, rel) : null
  }
  // Exam: the **attempt record is a standalone file** (an HTML node under the exam); what can
  // be opened is that record; the original (exam without attemptId) returns null and the opener
  // routes to the exam window. If the record isn't generated yet (old pre-grading data / file
  // not written), return null: better not to open than to open an empty tab.
  if (p.type === 'exam' || p.type === 'attempt') {
    const exam = findExamFromChip(store, p)
    if (!exam) return null
    const attemptId = p.attemptId ?? (p.type === 'attempt' && exam.attempts.length > 0 ? exam.attempts[exam.attempts.length - 1].id : undefined)
    if (!attemptId) return null
    if (!exam.attempts.some((a) => a.id === attemptId)) return null
    const record = getNodeOfKind(store, attemptNodeId(attemptId), 'file')
    const abs = record ? localPathOfFileNode(store, record) : null
    return record && abs ? { kind: 'local', path: abs } : null
  }

  const want = p.path ? normPath(p.path) : null

  /**
   * The chip's type is **how it was written at registration time**, not "what should open".
   *
   * The same deliverable may be written as doc (the tutor only has the node id and registers it
   * as a document for convenience) or as super (from the resource explorer / drag). Which tab
   * should open is decided by the node's own kind / viewer — there is only one rule for this
   * (learn/nodeTab), so cases like "clicking opens a blank teaching doc" do not recur because a
   * branch was missed. The super type here only counts when it truly points to a superdoc;
   * otherwise it stays "host + name" and continues matching by name below.
   */
  const record = p.nodeId ? getNode(store, p.nodeId) : undefined
  if (record && (p.type === 'doc' || p.type === 'super')) {
    const byKind = tabRefForNode(store, record)
    if (byKind && (p.type === 'doc' || byKind.kind === 'super')) return byKind
  }

  /**
   * Match by the carried nodeId first: host-dragged chips all carry it, one lookup suffices.
   *
   * **No path cross-check here anymore**: after node content is merged into one `.node.json`,
   * body/outline/note paths all point to the same file, so path has no discriminating power;
   * moreover chips in old sessions store the old-layout path (`{节点}.md`), and matching on it
   * would only break a batch of historical references. The criterion is now "nodeId present +
   * that thing still exists" — path degrades to a fallback when there is no nodeId.
   */
  const node = p.nodeId ? nodeById(store, p.nodeId) : undefined
  if (node) {
    if (p.type === 'doc') return { kind: 'teach', nodeId: node.id }
    if (p.type === 'note' && p.note) {
      const note = notesOf(node).find((n) => n.name === p.note)
      return note ? { kind: 'note', nodeId: note.id } : null
    }
    if (p.type === 'super' && p.name) {
      // Both superdoc forms count (old superdoc node / .html in files + viewer), single rule only
      const superdoc = getSuperdocsOfDoc(store, node.id).find((s) => s.title === p.name)
      return superdoc ? { kind: 'super', nodeId: superdoc.id } : null
    }
  }

  // Fallback: the chip carries no nodeId, only a path. Nodes number in the tens; running once on click is fine
  if (want) {
    const targetGoalId = p.goalId || store.activeGoalId
    const orderedNodes = targetGoalId
      ? [
          ...nodesOf(store).filter((n) => n.goalId === targetGoalId),
          ...nodesOf(store).filter((n) => n.goalId !== targetGoalId),
        ]
      : nodesOf(store)
    for (const n of orderedNodes) {
      const titlePath = nodePathOf(store, n.goalId, n.id)
      const rels = [nodeFilePath(n.goalId, n.id), titlePath]
      // Tolerate legacy chips' "title path + type suffix" notation ("root/node" is common in the delivery ledger; old references may carry /教学)
      if (p.type === 'doc') rels.push(titlePath + '/教学')
      if (p.type === 'note' && p.note) rels.push(titlePath + '/笔记/' + p.note)
      if (!rels.some((rel) => rel && normPath(rel) === want)) continue
      if (p.type === 'doc') return { kind: 'teach', nodeId: n.id }
      if (p.type === 'note' && p.note) {
        const note = notesOf(n).find((x) => x.name === p.note)
        if (note) return { kind: 'note', nodeId: note.id }
      }
      if (p.type === 'super' && p.name) {
        const superdoc = getSuperdocsOfDoc(store, n.id).find((s) => s.title === p.name)
        if (superdoc) return { kind: 'super', nodeId: superdoc.id }
      }
    }
  }
  return null
}

/**
 * Whether a payload can resolve to a real thing: it may return null, not a human-readable
 * sentence.
 *
 * Same source as tabRefFromChip (the opener's open logic) — it passes here, it opens on click;
 * both chip.build's pre-generation validation and chip.check's pre-delivery self-check go
 * through it; the resolution rules are written once here.
 * (The exam original has no tab shape — the opener routes it to the exam window — so its
 * existence is checked separately here, not via tabRefFromChip.)
 */
export function chipResolveProblem(store: LearnStore, p: ChipPayload): string | null {
  if (p.type === 'web') {
    if (!p.url) return '缺 url（完整网址）'
    try {
      const u = new URL(p.url)
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'url 只认 http/https'
    } catch {
      return 'url 解析不开（要完整网址，如 https://…）'
    }
    return null
  }
  if (p.type === 'local') return p.path ? null : '缺 path（本地文件的完整绝对路径）'
  if (p.type === 'ws') {
    if (p.dir) return p.nodeId && nodeById(store, p.nodeId) ? null : '目录 chip 要带所属节点的 nodeId'
    return p.path && wsChipUserRel(store, p.path, p.goalId, p.nodeId)
      ? null
      : '工作区文件路径定位不到（path 需为文件路径，如 "workspace/文件.md" 或 "docs/.../workspace/文件.md"）'
  }
  if (p.type === 'exam' || p.type === 'attempt') {
    const exam = findExamFromChip(store, p)
    if (!exam) return '没有这份试卷（examId 要从 exam.read 的回执里抄，或带 attemptId）'
    if (p.type === 'attempt') {
      const attemptId = p.attemptId ?? (exam.attempts.length > 0 ? exam.attempts[exam.attempts.length - 1].id : undefined)
      if (!attemptId) return '这份试卷还没有任何考试记录'
      if (!exam.attempts.some((a: ExamAttempt) => a.id === attemptId)) {
        return '这份试卷里没有这一次考试（attemptId 从 exam.read 的 history 里抄）'
      }
    }
    return null
  }
  return tabRefFromChip(store, p) ? null : '定位不到这份引用（path 要是数据树里的真实文档路径——用 chip.build 生成，不要手写）'
}

/**
 * What this file does: restores a chip reference (the #[{…}] payload) into an openable **tab
 * identity** (TabRef).
 *
 * A chip written by the tutor in a deliverable carries only what the model naturally knows
 * (path, name, exam id); opening it requires a lookup against the data tree — the path is a
 * product of nodeDocPath, and this reverse lookup does that: trust the nodeId brought by the
 * chip first (host-dragged chips carry it; reuse the path directly if it matches); if absent or
 * unmatched, walk all nodes and compare paths.
 * (The exam original now opens the read-only exam tab; its attempt records resolve to their
 * standalone HTML files first when an attemptId is present.)
 */

import type { ChipPayload } from '../lib/chipSyntax'

import { nodeFilePath, DOCS_DIR, GOALS_DIR, FILES_DIR, WORKSPACES_DIR, goalFilesDir } from './v4/paths'
import { nodeFileId } from './v4/paths'
import { nodePathOf } from './paths'
import { nodeById, nodesOf, normalizeKey, prereqIds, notesOf } from './v4/view'
import { getNode, getSuperdocsOfDoc } from './v4/selectors'
import { getNodeOfKind } from './v4/selectors'
import { attemptNodeId } from './v4/attemptNodes'
import { fileNodeForLocalPath, localPathOfFileNode } from './fileNodeCopy'
import { tabRefForNode, tabRefForPath } from './nodeTab'
import { examRecordsOf, toExam } from './v4/examOps'
import { fileNameOf, newWebKey } from './tabs'
import { resolveAliasUserRel } from './pathAliases'
import { userAbsPath } from '../lib/storage'
import type { KnowledgeNode, LearnStore, TabRef } from './types'
import type { Exam, ExamAttempt } from './exam'

/** Normalize an external path: backslashes → slashes, strip a leading ./ (the tutor and file manager write them inconsistently) */
function normPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '')
}

/**
 * Legacy file-chip path → a disk path relative to the current user.
 *
 * Historical chips used `@workspace/…`, `@workspaces/…`, `workspace/…`, goal-root+file or
 * `goals/{goal}/workspaces/{node}/…`. All of them now land in the single goal files area.
 */
export function fileChipUserRel(store: LearnStore, raw: string, goalId?: string, _nodeId?: string): string | null {
  const p = normPath(raw)
  if (!p) return null
  const activeGoal = goalId ?? store.activeGoalId ?? undefined
  if (p.startsWith('@')) {
    return resolveAliasUserRel(p, { goalId: activeGoal })
  }
  const segments = p.split('/').map((s) => s.trim()).filter(Boolean)
  if (!segments.length) return null
  if (segments[0] === DOCS_DIR) return p
  if (segments[0] === GOALS_DIR) {
    // goals/{goal}/files/… is already canonical; legacy goals/{goal}/workspaces/… maps into files/
    if (segments.length >= 4 && segments[2] === FILES_DIR) return p
    if (segments.length >= 4 && segments[2] === WORKSPACES_DIR) {
      const goal = segments[1]
      const folder = segments[3]
      const knownNodeFolder = nodesOf(store).some((n) => n.goalId === goal && nodeFileId(n.id) === folder)
      if (knownNodeFolder) {
        return [GOALS_DIR, goal, FILES_DIR, ...segments.slice(4)].join('/')
      }
      return [GOALS_DIR, goal, FILES_DIR, ...segments.slice(3)].join('/')
    }
    return p
  }
  if (segments[0] === 'workspace') {
    const rest = segments.slice(1)
    if (!rest.length || !activeGoal) return null
    return `${goalFilesDir(activeGoal)}/${rest.join('/')}`
  }
  // Tutor-written chip: "[goal root][node chain]/file" — walk the node chain, the rest is the file path.
  let cursor: KnowledgeNode | undefined
  let i = 0
  const first = segments[0]
  const targetGoal = activeGoal ? store.goals.find((g) => g.id === activeGoal) : null
  const defaultRoot = targetGoal ? nodesOf(store).find((n) => n.goalId === targetGoal.id) : nodesOf(store)[0]
  if (first.startsWith('#')) {
    cursor = nodesOf(store).find((n) => n.id === first.slice(1).trim())
    i = 1
  } else {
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
  const rest = segments.slice(i)
  if (rest[0] === 'workspace') rest.shift()
  if (!rest.length) return null
  return `${goalFilesDir(cursor.goalId)}/${rest.join('/')}`
}

export function findExamFromChip(store: LearnStore, p: ChipPayload): Exam | undefined {
  const exams = examRecordsOf(store).map((r) => toExam(store, r))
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
    const wanted = p.path.replace(/\/(teaching|notes|outline)$/i, '').replace(/\\/g, '/').trim().replace(/\/+$/, '')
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
  // Local path: let the content browser decide what viewer that real path opens as
  if (p.type === 'local') return p.path ? tabRefForPath(store, p.path, p.title, p.goalId) : null
  // Legacy workspace chip: resolve into the goal files area and open as a normal local tab.
  if (p.type === 'ws') {
    if (p.dir) return p.nodeId ? { kind: 'teach', nodeId: p.nodeId } : null
    const rel = p.path ? fileChipUserRel(store, p.path, p.goalId, p.nodeId) : null
    const abs = rel ? (userAbsPath(rel) ?? rel) : null
    if (!abs) return null
    const bound = fileNodeForLocalPath(store, abs)
    const goalId = p.goalId ?? bound?.goalId
    return {
      kind: 'local',
      path: abs,
      title: p.title ? fileNameOf(p.title) : fileNameOf(rel ?? abs),
      ...(bound ? { fileNodeId: bound.id } : {}),
      ...(goalId ? { goalId } : {}),
    }
  }
  // Exam: a paper without an attemptId opens the read-only exam tab (the "开考" button inside
  // opens the exam window). An attempt (or an old chip carrying attemptId) still prefers the
  // standalone attempt record file when it exists; exam chips without a usable record fall back
  // to the paper tab, while attempt-only chips keep returning null as before.
  if (p.type === 'exam' || p.type === 'attempt') {
    const exam = findExamFromChip(store, p)
    if (!exam) return null
    const examTab: TabRef = { kind: 'exam', nodeId: exam.id }
    const attemptId =
      p.attemptId ?? (p.type === 'attempt' && exam.attempts.length > 0 ? exam.attempts[exam.attempts.length - 1].id : undefined)
    if (attemptId) {
      const knownAttempt = exam.attempts.some((a) => a.id === attemptId)
      if (!knownAttempt) return p.type === 'exam' ? examTab : null
      const record = getNodeOfKind(store, attemptNodeId(attemptId), 'file')
      const abs = record ? localPathOfFileNode(store, record) : null
      if (record && abs) return { kind: 'local', path: abs }
      return p.type === 'exam' ? examTab : null
    }
    return p.type === 'exam' ? examTab : null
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
      if (p.type === 'doc') rels.push(titlePath + '/teaching')
      if (p.type === 'note' && p.note) rels.push(titlePath + '/notes/' + p.note)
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
 * (The exam original and its attempts both have tab shapes now: the original paper opens the
 * exam tab, and an attempt opens its standalone record file.)
 */
export function chipResolveProblem(store: LearnStore, p: ChipPayload): string | null {
  if (p.type === 'web') {
    if (!p.url) return 'Missing url (full web address)'
    try {
      const u = new URL(p.url)
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'url accepts only http/https'
    } catch {
      return 'url cannot be parsed (provide a full web address, e.g. https://…)'
    }
    return null
  }
  if (p.type === 'local') {
    if (!p.path) return 'Missing path (full absolute path to a local file)'
    if (!/^(?:[A-Za-z]:[\\/]|\/|\\\\|goals\/|docs\/|users\/)/.test(p.path)) {
      return 'File path cannot be resolved (use an absolute path or a @files/… / @docs/… / @goal/… alias)'
    }
    return null
  }
  if (p.type === 'ws') {
    if (p.dir) return p.nodeId && nodeById(store, p.nodeId) ? null : 'A directory chip must carry the nodeId of its owning node'
    return p.path && fileChipUserRel(store, p.path, p.goalId, p.nodeId)
      ? null
      : 'File path cannot be resolved (use @files/… or goals/…/files/…)'
  }
  if (p.type === 'exam' || p.type === 'attempt') {
    const exam = findExamFromChip(store, p)
    if (!exam) return 'No such paper (copy examId from the exam.read receipt, or include attemptId)'
    if (p.type === 'attempt') {
      const attemptId = p.attemptId ?? (exam.attempts.length > 0 ? exam.attempts[exam.attempts.length - 1].id : undefined)
      if (!attemptId) return 'This paper has no attempt records yet'
      if (!exam.attempts.some((a: ExamAttempt) => a.id === attemptId)) {
        return 'This attempt does not exist in the paper (copy attemptId from the history in exam.read)'
      }
    }
    return null
  }
  return tabRefFromChip(store, p) ? null : 'Cannot resolve this reference (path must be a real document path in the data tree — generate it with chip.build, do not hand-write it)'
}

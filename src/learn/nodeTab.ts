/**
 * 'What tab opens for this node' — the **single** source of the decision.
 *
 * The node kind (doc / superdoc / classroom / exam / video / file / web) determines the
 * tab shape, while `file` also depends on `viewer`: a .html / .lesson.xml / .exam.xml
 * with a viewer is respectively a superdoc, classroom, or paper; everything else is a
 * plain file.
 *
 * Why it was extracted: the same rule used to be scattered in three places (node-link
 * jump, delivery-ledger chip, the open-tab fallback path); each new shape had to be
 * patched in all three — the missed place showed up as 'there is clearly something, but
 * clicking opens a blank document'. Now both opening (tabRefFromChip) and openability
 * pre-check (chipResolveProblem) read from here, so the two sides can no longer drift
 * apart.
 */

import type { LearnStore, TabRef } from './types'
import type { NodeRecord } from './v4/types'
import { localPathOfFileNode } from './fileNodeCopy'
import { getNode } from './v4/selectors'

/** Node -> tab identity; nodes with no openable shape (directory, grouping) return null */
export function tabRefForNode(store: LearnStore, node: NodeRecord): TabRef | null {
  switch (node.kind) {
    case 'doc':
      return { kind: 'teach', nodeId: node.id }
    case 'superdoc':
      return { kind: 'super', nodeId: node.id }
    case 'exam': {
      const exam = node as NodeRecord<'exam'>
      return {
        kind: 'exam',
        nodeId: exam.id,
        ...(exam.data.attempts[0] ? { attemptId: exam.data.attempts[0].id } : {}),
      }
    }
    case 'classroom':
      return { kind: 'classroom', nodeId: node.id, goalId: node.goalId }
    case 'video': {
      const video = node as NodeRecord<'video'>
      return video.data.videoId
        ? { kind: 'video', nodeId: video.id, videoId: video.data.videoId, goalId: video.goalId }
        : null
    }
    case 'file': {
      const file = node as NodeRecord<'file'>
      if (file.data.viewer === 'superdoc') return { kind: 'super', nodeId: file.id }
      if (file.data.viewer === 'classroom') return { kind: 'classroom', nodeId: file.id, goalId: file.goalId }
      if (file.data.viewer === 'exam') {
        const attempt = file.data.exam?.attempts[0]
        return { kind: 'exam', nodeId: file.id, ...(attempt ? { attemptId: attempt.id } : {}) }
      }
      const path = localPathOfFileNode(store, file)
      return path ? { kind: 'local', path, title: file.title, fileNodeId: file.id, goalId: file.goalId } : null
    }
    case 'web': {
      const web = node as NodeRecord<'web'>
      return {
        kind: 'web',
        url: web.data.url,
        key: 'fn_' + web.id,
        fileNodeId: web.id,
        goalId: web.goalId,
      }
    }
    default:
      return null
  }
}

/**
 * The superdoc tab id pointing at a node that can no longer open a super tab.
 *
 * Use: after the Agent deletes a superdoc, a tab pointing into empty space opens on a
 * blank page and must be pruned. The criterion must come from **one authority**
 * (tabRefForNode), not recognize some node shape: a superdoc has both a `superdoc` node
 * and a `file` + `viewer:'superdoc'` form; code recognizing only one form treats the
 * other's tab as 'document deleted' and closes it right after opening.
 */
export function deadSuperTabIds(store: LearnStore, docArea: LearnStore['docArea']): string[] {
  const out: string[] = []
  for (const group of docArea.groups) {
    for (const tab of group.tabs) {
      const ref = tab.ref
      if (ref.kind !== 'super') continue
      const node = getNode(store, ref.nodeId)
      if (!node) {
        out.push(tab.id)
        continue
      }
      const home = tabRefForNode(store, node)
      if (!(home && home.kind === 'super' && home.nodeId === ref.nodeId)) out.push(tab.id)
    }
  }
  return out
}

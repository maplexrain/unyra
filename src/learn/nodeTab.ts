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
import { fileNodeForLocalPath, localPathOfFileNode } from './fileNodeCopy'
import { getNode } from './v4/selectors'
import { decodeNodeFileId, parseNodeFilePath } from './v4/paths'
import { parseAlias, resolveFileUrlRef } from './pathAliases'
import { diskPathKey, userAbsPath, userAbsPrefix } from '../lib/storage'

/** Node -> tab identity; nodes with no openable shape (directory, grouping) return null */
export function tabRefForNode(store: LearnStore, node: NodeRecord): TabRef | null {
  switch (node.kind) {
    case 'doc':
      return { kind: 'teach', nodeId: node.id }
    case 'superdoc':
      return { kind: 'super', nodeId: node.id }
    case 'exam':
      // Exam tab is a read-only preview of the original paper; attempts are opened through their
      // standalone record files, so the tab identity never carries an attemptId.
      return { kind: 'exam', nodeId: node.id }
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
      if (file.data.fileKind === 'web' || /^https?:\/\//i.test(file.data.url ?? '')) {
        return file.data.url
          ? { kind: 'web', url: file.data.url, key: 'fn_' + file.id, fileNodeId: file.id, goalId: file.goalId }
          : null
      }
      if (file.data.viewer === 'superdoc') return { kind: 'super', nodeId: file.id }
      if (file.data.viewer === 'classroom') return { kind: 'classroom', nodeId: file.id, goalId: file.goalId }
      if (file.data.viewer === 'exam' || /\.exam\.xml$/i.test(file.data.url ?? '')) return { kind: 'exam', nodeId: file.id }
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

function userRelUnderAbsPath(absPath: string): string | null {
  const prefix = userAbsPrefix()
  if (!prefix) return null
  const a = diskPathKey(absPath).trim().replace(/\/+$/, '')
  const p = diskPathKey(prefix).trim().replace(/\/+$/, '')
  if (a.length <= p.length || !a.slice(0, p.length).toLowerCase().startsWith(p.toLowerCase())) return null
  if (a[p.length] !== '/') return null
  return a.slice(p.length + 1)
}

/** Absolute disk path → tail `goals/{goalId}/nodes/{file}.json` even when the data root is not cached yet. */
function goalsRelOfAbsPath(path: string): string | null {
  const norm = path.replace(/\\/g, '/')
  const m = norm.match(/(?:^|\/)(goals\/[^/]+\/nodes\/[^/]+\.json)$/i)
  return m ? m[1] : null
}

function nodeByFileId(store: LearnStore, fileId: string): NodeRecord | undefined {
  const id = decodeNodeFileId(fileId)
  const direct = store.nodes[id]
  if (direct) return direct
  return Object.values(store.nodes).find((n) => decodeNodeFileId(n.id) === id)
}

/** Resolve a node-record path (`@docs/<id>`, `@goal/nodes/{file}.json`, or a real disk path to `nodes/{file}.json`) back to its node. */
export function nodeFromRecordPath(store: LearnStore, rawPath: string): NodeRecord | undefined {
  const p = rawPath.trim().replace(/\\/g, '/')
  if (!p) return undefined
  if (p.startsWith('@')) {
    const alias = parseAlias(p)
    if (!alias) return undefined
    if (alias.alias === 'docs') {
      if (!alias.rest) return undefined
      return nodeByFileId(store, alias.rest.replace(/\.json$/i, ''))
    }
    if (alias.alias === 'goal') {
      const m = alias.rest.match(/^nodes\/([^/]+)\.json$/i)
      return m ? nodeByFileId(store, m[1]) : undefined
    }
    return undefined
  }
  const parsed = parseNodeFilePath(userRelUnderAbsPath(p) ?? goalsRelOfAbsPath(p) ?? p)
  if (!parsed) return undefined
  const node = store.nodes[parsed.nodeId]
  if (node && node.goalId === parsed.goalId) return node
  const fallback = nodeByFileId(store, parsed.nodeId)
  return fallback?.goalId === parsed.goalId ? fallback : undefined
}

/**
 * Content-browser entry: a real path (absolute or alias) -> the tab identity the viewer decides.
 * File nodes keep their own viewer rule (`@files/x.sdoc.html` -> superdoc, `.exam.xml` -> exam);
 * node-record paths (`@docs/<id>`) open as their node kind; everything else is a plain local file.
 */
export function tabRefForPath(store: LearnStore, rawPath: string, title?: string, goalId?: string): TabRef | null {
  const p = rawPath.trim().replace(/\\/g, '/')
  if (!p) return null
  let path = p
  if (p.startsWith('@') && parseAlias(p)?.alias !== 'docs') {
    const ref = resolveFileUrlRef(p, { goalId: goalId ?? store.activeGoalId ?? undefined })
    if (ref) path = ref.kind === 'absolute' ? ref.path : userAbsPath(ref.path) ?? ref.path
  }
  const fileNode = fileNodeForLocalPath(store, path)
  if (fileNode) {
    const ref = tabRefForNode(store, fileNode)
    if (ref) {
      if (title && ref.kind === 'local' && !ref.title) return { ...ref, title }
      return ref
    }
  }
  const node = nodeFromRecordPath(store, path)
  if (node) {
    const ref = tabRefForNode(store, node)
    if (ref) return ref
  }
  return { kind: 'local', path, ...(title ? { title } : {}) }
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

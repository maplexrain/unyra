/**
 * Synchronizer for the classroom file node (`.lesson.xml`) → node summary.
 *
 * Like the paper, XML is the source of truth: after the agent writes the file, if only the file
 * was updated without writing `viewerMeta.scenes`, the canvas keeps treating the classroom as an
 * empty shell. This fills that gap once at startup / card open.
 */

import type { LearnStore } from '../types'
import type { NodeRecord } from './types'
import { resolveFileUrlRef } from '../pathAliases'
import { userAbsPath } from '../../lib/storage'
import { readLocalFile } from '../../lib/localFiles'
import { parseLessonXml } from '../classroom/xml'
import { updateNodeInStore } from './storeOps'
import { renameFileNodeInStore } from './fileRename'
import { isPlaceholderFileTitle } from './fileTitlePlaceholders'

function lessonFileNode(store: LearnStore, nodeId: string): NodeRecord<'file'> | null {
  const node = store.nodes[nodeId]
  if (!node || node.kind !== 'file') return null
  const data = (node as NodeRecord<'file'>).data
  if (data.fileKind === 'web' || /^https?:/i.test(data.url ?? '')) return null
  if (data.viewer === 'classroom' || /\.lesson\.xml$/i.test(data.url ?? '')) {
    return node as NodeRecord<'file'>
  }
  return null
}

export interface LessonFileSyncOk {
  ok: true
  store: LearnStore
  changed: boolean
  sceneCount: number
  /** Authoritative url after sync (a rename means it is already the new path); handed back to the agent in the receipt, no guessing needed */
  url?: string
  renamed?: boolean
  warnings?: string[]
}

export type LessonFileSyncResult = LessonFileSyncOk | { ok: false; error: string }

export async function syncLessonFileNode(
  store: LearnStore,
  nodeId: string,
): Promise<LessonFileSyncResult> {
  const node = lessonFileNode(store, nodeId)
  if (!node) return { ok: false, error: 'This node is not a classroom file' }
  const ref = resolveFileUrlRef(node.data.url, { goalId: node.goalId })
  if (!ref) return { ok: false, error: 'The classroom path could not be resolved; please re-select the file' }
  const absPath = ref.kind === 'absolute' ? ref.path : userAbsPath(ref.path)
  if (!absPath) return { ok: false, error: 'The classroom file could not be located on disk' }

  const read = await readLocalFile(absPath)
  if (!read.ok) return { ok: false, error: read.error || 'Failed to read the classroom file' }
  const parsed = parseLessonXml(read.content)
  if (!parsed.ok) return { ok: false, error: `Classroom XML parse failed: ${parsed.error}` }

  const scenes = parsed.course.scenes.length
  const empty = scenes === 0
  const xmlTitle = parsed.course.title?.trim()
  const shouldRename =
    Boolean(xmlTitle) &&
    !/^(classroom|new classroom|课堂|新课堂)$/i.test(xmlTitle) &&
    isPlaceholderFileTitle(node.title) &&
    xmlTitle !== node.title.trim()
  const metaOutdated =
    node.data.viewerMeta?.scenes !== scenes ||
    node.data.contentEmpty !== empty ||
    node.data.viewer !== 'classroom'
  if (!metaOutdated && !shouldRename) return { ok: true, store, changed: false, sceneCount: scenes }

  const written = updateNodeInStore(store, node.id, {
    data: {
      viewer: 'classroom',
      viewerMeta: { ...(node.data.viewerMeta ?? {}), scenes },
      contentEmpty: empty,
    },
  })
  if (!written.ok) return { ok: false, error: written.error }

  let nextStore = written.store
  const warnings: string[] = []
  let renamedUrl: string | undefined
  let renamed = false
  if (shouldRename && xmlTitle) {
    const r = await renameFileNodeInStore(nextStore, node.id, xmlTitle)
    if (r.ok) {
      nextStore = r.store
      renamed = true
      renamedUrl = r.url
      if (r.warnings?.length) warnings.push(...r.warnings)
    } else {
      // A rename failure must not be counted as "synced": the node still points at the old name, so the next open fails to find the path
      warnings.push(`Classroom content was written, but renaming failed: ${r.error}`)
    }
  }
  const afterUrl = (nextStore.nodes[node.id] as NodeRecord<'file'> | undefined)?.data.url
  return {
    ok: true,
    store: nextStore,
    changed: true,
    sceneCount: scenes,
    ...(renamedUrl ?? afterUrl ? { url: renamedUrl ?? afterUrl } : {}),
    renamed,
    ...(warnings.length ? { warnings } : {}),
  }
}

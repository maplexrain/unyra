/**
 * When deleting a file node, also remove its real file in the goal's `files/`.
 *
 * Only managed area (`@files/…`) cases with no other file node referencing the same path
 * are handled:
 * - files-area URLs (including legacy aliases canonicalized to `@files/…`) are owned by the app;
 * - an absolute path / web URL may be an external file, and mistakingly deleting it
 *   costs too much;
 * - when the same file is referenced by two cards, deleting one card must not pull the
 *   file out from under the other.
 */

import type { LearnStore } from '../types'
import type { NodeRecord } from './types'
import { goalFilesDir, readGoalFilesManifest, writeGoalFilesManifest } from './fileOps'
import { canonicalFileUrl, resolveFileUrlRef } from '../pathAliases'
import { removeUserPath, userAbsPath } from '../../lib/storage'

function canonicalKey(raw: string): string {
  return canonicalFileUrl(raw).replace(/\\/g, '/').toLowerCase()
}

function relOfUrl(raw: string): string | null {
  const canonical = canonicalFileUrl(raw)
  if (!/^@files\//i.test(canonical)) return null
  const rel = canonical.replace(/^@files\//i, '').replace(/\\/g, '/')
  const parts = rel.split('/').filter(Boolean)
  if (!parts.length || parts.some((p) => p === '..' || p === '.')) return null
  return parts.join('/')
}

function fileNameOfUrl(raw: string): string | null {
  return relOfUrl(raw)?.split('/').pop() ?? null
}

function absOf(url: string, goalId: string): string | null {
  const ref = resolveFileUrlRef(url, { goalId })
  if (!ref) return null
  return ref.kind === 'absolute' ? ref.path : (userAbsPath(ref.path) ?? ref.path)
}

/** Whether another file node still references the same real file (both same-URL and same-absolute-path forms count). */
function referencedByOther(store: LearnStore, node: NodeRecord<'file'>): boolean {
  const selfUrl = canonicalKey(node.data.url)
  const selfAbs = absOf(node.data.url, node.goalId)
  const selfAbsKey = selfAbs ? selfAbs.replace(/\\/g, '/').toLowerCase() : ''
  for (const other of Object.values(store.nodes)) {
    if (other.id === node.id || other.kind !== 'file') continue
    const otherFile = other as NodeRecord<'file'>
    if (canonicalKey(otherFile.data.url) === selfUrl) return true
    if (!selfAbsKey) continue
    const otherAbs = absOf(otherFile.data.url, otherFile.goalId)
    if (otherAbs && otherAbs.replace(/\\/g, '/').toLowerCase() === selfAbsKey) return true
  }
  return false
}

/**
 * Delete the real file backing the file node. Async but no need to await: the node has
 * already left the graph; a failed disk cleanup leaves at most an orphan file, and the
 * next same-name creation yields to it per manifest.
 */
export async function deleteFileOfNode(store: LearnStore, node: NodeRecord): Promise<boolean> {
  if (node.kind !== 'file') return false
  const file = node as NodeRecord<'file'>
  if (file.data.fileKind === 'web') return false
  /* Early file nodes had no fileKind: unless it is a web page, treat it as a local file */

  const rel = relOfUrl(file.data.url)
  const fileName = fileNameOfUrl(file.data.url)
  const dir = goalFilesDir(store, file.goalId)
  if (!rel || !fileName || !dir) return false
  if (referencedByOther(store, file)) return false

  try {
    const removed = await removeUserPath(`${dir}/${rel}`)
    if (!removed) return false
    const manifest = await readGoalFilesManifest(store, file.goalId)
    const files = manifest.files.filter((entry) => {
      const name = entry.fileName.replace(/\\/g, '/').toLowerCase()
      if (name === rel.toLowerCase()) return false
      return rel.includes('/') || name !== fileName.toLowerCase()
    })
    if (files.length !== manifest.files.length) {
      await writeGoalFilesManifest(store, file.goalId, { version: 1, files })
    }
    return true
  } catch (err) {
    console.warn('[file] Failed to delete the node file:', fileName, err)
    return false
  }
}

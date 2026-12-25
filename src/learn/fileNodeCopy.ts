/**
 * "Copy self-healing" for file nodes: the card says `@files/{name}`, but the file may be
 * missing on disk.
 *
 * Copies are missing for two reasons:
 * - Legacy "generate node" wrote only the card without copying (or copied to the old
 *   `docs/{goal}/files`);
 * - The user manually cleared the goal's files directory.
 *
 * As long as the node keeps `sourcePath`, a copy can be restored from the original before
 * opening; afterward the card's `url` is also corrected to the actual file name (dedup
 * by hash may rename it).
 */
import type { LearnStore } from './types'
import type { NodeRecord } from './v4/types'
import { fileNameOf } from './tabs'
import { goalFilesDir, uploadGoalFileWithHash } from './v4/fileOps'
import { updateFileNode } from './v4/view'
import { readLocalFileBytes } from '../lib/localFiles'
import { userAbsPath } from '../lib/storage'
import { canonicalFileUrl, fileNameFromPath, resolveFileUrlRef } from './pathAliases'
import { native } from '../lib/native'

export interface FileNodeCopy {
  store: LearnStore
  absPath: string
}

export type FileNodeCopyResult = FileNodeCopy | { error: string }

const FILES_URL = /^@files\//i

function normalizePath(p: string): string {
  return canonicalFileUrl(p).replace(/\\/g, '/').toLowerCase()
}

/** File URL (`@files/…` including canonicalized legacy aliases, or legacy absolute path) → absolute disk path */
export function localPathOfFileNode(_store: LearnStore, node: NodeRecord<'file'>): string | null {
  const ref = resolveFileUrlRef(node.data.url, { goalId: node.goalId })
  if (!ref) return null
  if (ref.kind === 'absolute') return ref.path
  return userAbsPath(ref.path) ?? ref.path
}

/** Whether a file URL goes through the goal files area: only this area can self-heal a copy from sourcePath */
function filesRelOf(url: string): string | null {
  const canonical = canonicalFileUrl(url)
  return FILES_URL.test(canonical) ? canonical.replace(FILES_URL, '') : null
}

/**
 * Which file card does this local path belong to? Fill `fileNodeId` with it before opening
 * the tab — without this layer, opening `goals/{id}/files/x.pdf` from the explorer /
 * relation jump becomes a plain external-file tab, and the PDF cannot read the node's
 * annotations and OCR cache (looks exactly like "cache lost").
 */
export function fileNodeForLocalPath(
  store: LearnStore,
  path: string,
): NodeRecord<'file'> | undefined {
  const key = normalizePath(path)
  if (!key) return undefined
  const nodes = Object.values(store.nodes).filter(
    (n): n is NodeRecord<'file'> =>
      n.kind === 'file' && (n as NodeRecord<'file'>).data.fileKind !== 'web',
  )
  const hits = nodes.filter((n) => {
    if (normalizePath(n.data.url) === key) return true
    if (n.data.sourcePath && normalizePath(n.data.sourcePath) === key) return true
    const abs = localPathOfFileNode(store, n)
    return !!abs && normalizePath(abs) === key
  })
  // Relative `@files/…` points to a different copy in each goal: prefer the current goal, avoid taking someone else's same-named file.
  const hit = hits.find((n) => n.goalId === store.activeGoalId) ?? hits[0]
  if (hit) return hit
  // Relative `@files/{name}` may collide across goals: check the current goal first, then fall back to the unique hit
  if (!key.includes('/')) {
    const sameName = nodes.filter((n) => normalizePath(n.data.url) === normalizePath('@files/' + key))
    return (
      sameName.find((n) => n.goalId === store.activeGoalId) ??
      (sameName.length === 1 ? sameName[0] : undefined)
    )
  }
  return undefined
}

/** Landing check before opening a file node: heal a missing copy from sourcePath; return a displayable reason if healing fails */
export async function ensureFileNodeCopy(
  store: LearnStore,
  node: NodeRecord<'file'>,
): Promise<FileNodeCopyResult> {
  const url = canonicalFileUrl(node.data.url)
  const ref = resolveFileUrlRef(url, { goalId: node.goalId })
  if (!ref) return { error: "This file node's path cannot be resolved; the path is stale, please re-set it" }

  // Legacy line / manually declared absolute file: open as-is, only confirm existence
  if (ref.kind === 'absolute') {
    try {
      const stat = await native().files.stat(ref.path)
      if (stat.ok && stat.exists !== false) return { store, absPath: ref.path }
      return { error: 'The file at this path no longer exists; please re-set the file path' }
    } catch {
      return { store, absPath: ref.path }
    }
  }

  const absPath = userAbsPath(ref.path) ?? ref.path
  const fileName = filesRelOf(url)

  /*
   * Confirm existence against the parsed real disk path first.
   *
   * Scanning only the goal files root is not enough: after `@files/…` expanded from "one
   * copy only" to allowing subdirectories, a nested path like
   * `@files/Calculus/Vol-1/….pdf` is never found in the root and would be misjudged as a
   * missing copy.
   */
  try {
    const stat = await native().files.stat(absPath)
    if (stat.ok && stat.exists !== false) return { store, absPath }
  } catch {
    return { store, absPath }
  }

  // An alias that is not `@files/…` gets only an existence check; it has no "heal copy from sourcePath" semantics
  if (fileName === null) {
    return { error: 'The file this node points to no longer exists; please re-set the path' }
  }

  const dir = goalFilesDir(store, node.goalId)
  if (!dir) return { error: 'Cannot find the goal directory this file node belongs to' }

  const sourcePath = node.data.sourcePath?.trim()
  if (!sourcePath) {
    return { error: 'The copy for this file node is missing, and the original file path was not recorded; regenerate the node from the file tab' }
  }
  const bytes = await readLocalFileBytes(sourcePath)
  if (!bytes.ok) {
    return { error: bytes.error ?? 'The original file cannot be read; the copy cannot be healed' }
  }
  /*
   * Auto-healed copies uniformly land back in the flat `@files/{file name}` line: legacy
   * nested `@files/…` has no original relative directory to restore from when the file is
   * missing; at least "openable" is guaranteed, and the card's url is corrected to the
   * actual landing point.
   */
  const uploadName = fileNameFromPath(url) || fileNameOf(sourcePath) || 'file'
  const uploaded = await uploadGoalFileWithHash(store, node.goalId, {
    name: uploadName,
    data: bytes.bytes,
    mimeType: bytes.mime,
  })
  if ('error' in uploaded) return { error: `Failed to restore the copy: ${uploaded.error}` }

  let nextStore = store
  if (uploaded.url !== node.data.url) {
    const patched = updateFileNode(store, node.id, { url: uploaded.url })
    if ('error' in patched) return { error: patched.error }
    nextStore = patched.store
  }
  const nextAbs = userAbsPath(`${dir}/${uploaded.fileName}`) ?? `${dir}/${uploaded.fileName}`
  return { store: nextStore, absPath: nextAbs }
}

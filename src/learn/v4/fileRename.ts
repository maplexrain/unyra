/**
 * Renaming a file node = changing the node title + real file + file manifest + open tabs, all in
 * four places together.
 *
 * Local files only; renaming a web node still changes only the card face title. Path scope
 * supports `@files/…` (including legacy aliases canonicalized to files) and legacy absolute paths — an absolute path is renamed
 * only within its original directory, never moved across directories.
 *
 * Key constraints:
 * - The same real file may be referenced by multiple file cards: after renaming, all cards
 *   pointing at it get their url swapped together; others' references must not break;
 * - Move the file before changing the store; if the move fails, return the error verbatim and do
 *   not touch the node title;
 * - The `@files` manifest must sync too; on failure, move the file back, avoiding 'disk says B,
 *   manifest says A'.
 */

import type { LearnStore } from '../types'
import type { NodeRecord } from './types'
import { commitGraphInStore } from './storeOps'
import { getV4Graph } from './selectors'
import { updateNode } from './ops'
import { canonicalFileUrl, fileNameFromPath, isAbsolutePath, parseAlias, resolveFileUrlRef } from '../pathAliases'
import { userAbsPath } from '../../lib/storage'
import { native } from '../../lib/native'
import { readGoalFilesManifest, writeGoalFilesManifest } from './fileOps'
import type { NodePatch } from './types'
import { tabKey } from '../tabs'

export interface RenameFileNodeOk {
  ok: true
  store: LearnStore
  title: string
  url: string
  absPath: string
  /** Human-readable note when the file moved but some cards (or manifest / tabs) did not catch up; the caller must carry it into the reply */
  warnings?: string[]
}

export type RenameFileNodeResult = RenameFileNodeOk | { ok: false; error: string }

function normalizedPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

function extOfName(name: string): string {
  return name.match(/(\.(?:lesson|exam)\.xml|\.[^.]+)$/i)?.[0]?.toLowerCase() ?? ''
}

function stripKnownExt(name: string): string {
  return name.replace(/\.(lesson\.xml|exam\.xml|markdown|md|txt|tex|docx|html?)$/i, '')
}

/**
 * User-entered title -> new file name.
 * Keep the extension as the user wrote it if present; otherwise inherit the old file extension
 * (including compound suffixes like `.lesson.xml` / `.exam.xml`).
 */
export function renameTitleToFileName(title: string, oldName: string): string {
  const raw = title.trim().replace(/[\\/]/g, '_').replace(/[<>:"|?*\x00-\x1f]/g, '_').trim()
  const safe = raw || stripKnownExt(oldName) || 'file'
  const hasExt = /\.(lesson\.xml|exam\.xml|markdown|md|txt|tex|docx|html?)$/i.test(safe)
  return hasExt ? safe : `${safe}${extOfName(oldName)}`
}

/** Card face title: structural files (paper / classroom / super doc) do not put the extension in the title; plain files follow the file name */
function titleForRenamedFile(fileName: string, viewer: NodeRecord<'file'>['data']['viewer']): string {
  if (viewer) return stripKnownExt(fileName)
  return fileName
}

function withSuffix(name: string, n: number): string {
  const ext = extOfName(name)
  const stem = ext ? name.slice(0, -ext.length) : name
  return `${stem} (${n})${ext}`
}

async function targetNameIsFree(absPath: string): Promise<boolean> {
  try {
    const stat = await native().files.stat(absPath)
    if (!stat.ok) return true
    return stat.exists === false
  } catch {
    return true
  }
}

async function uniqueTargetPath(absPath: string): Promise<string> {
  const slash = Math.max(absPath.lastIndexOf('/'), absPath.lastIndexOf('\\'))
  const dir = slash >= 0 ? absPath.slice(0, slash) : ''
  const name = slash >= 0 ? absPath.slice(slash + 1) : absPath
  let candidate = absPath
  for (let n = 2; n <= 99; n++) {
    if (await targetNameIsFree(candidate)) return candidate
    candidate = `${dir ? dir + (absPath.includes('\\') ? '\\' : '/') : ''}${withSuffix(name, n)}`
  }
  throw new Error('Too many files with the same name; cannot rename')
}

function joinDir(absPath: string, fileName: string): string {
  const slash = Math.max(absPath.lastIndexOf('/'), absPath.lastIndexOf('\\'))
  if (slash < 0) return fileName
  return `${absPath.slice(0, slash + 1)}${fileName}`
}

function aliasUrlOf(oldUrl: string, newFileName: string): string {
  const parsed = parseAlias(oldUrl)
  if (!parsed) return oldUrl
  const parts = parsed.rest.split('/').filter(Boolean)
  parts.pop()
  return `@${parsed.alias}/${[...parts, newFileName].join('/')}`
}

/** Local tabs pointing at this file: path, title, and tab id swapped together (id derived from tabKey) */
function patchLocalTabs(store: LearnStore, nodeId: string, oldAbs: string, newAbs: string, title: string): LearnStore {
  const oldKey = normalizedPath(oldAbs)
  const renames = new Map<string, string>()
  let changed = false
  const groups = store.docArea.groups.map((group) => {
    let groupChanged = false
    const tabs = group.tabs.map((tab) => {
      const ref = tab.ref
      if (ref.kind !== 'local') return tab
      const sameNode = ref.fileNodeId === nodeId
      const samePath = normalizedPath(ref.path) === oldKey
      if (!sameNode && !samePath) return tab
      groupChanged = true
      changed = true
      const nextRef = { ...ref, path: newAbs, title }
      const nextId = tabKey(nextRef)
      if (nextId !== tab.id) renames.set(tab.id, nextId)
      return { ...tab, id: nextId, ref: nextRef }
    })
    if (!groupChanged) return group
    return {
      ...group,
      tabs,
      ...(group.active && renames.has(group.active) ? { active: renames.get(group.active)! } : {}),
    }
  })
  if (!changed) return store
  const docArea = { ...store.docArea, groups }
  if (!renames.size || !store.docArea.tabOwners) return { ...store, docArea }
  const tabOwners = Object.fromEntries(
    Object.entries(store.docArea.tabOwners).map(([owner, ids]) => [
      owner,
      Array.from(new Set(ids.map((id) => renames.get(id) ?? id))),
    ]),
  )
  return { ...store, docArea: { ...docArea, tabOwners } }
}

export async function renameFileNodeInStore(
  store: LearnStore,
  nodeId: string,
  title: string,
  options?: {
    /** Explicit on-disk file name (keeps a suffix pattern other than the display title) */
    fileName?: string
    /** Explicit card/tab display title when it differs from the file name derived title */
    displayTitle?: string
  },
): Promise<RenameFileNodeResult> {
  const node = store.nodes[nodeId] as NodeRecord<'file'> | undefined
  if (!node || node.kind !== 'file') return { ok: false, error: 'This file node no longer exists' }
  const value = title.trim()
  if (!value) return { ok: false, error: 'Node title cannot be empty' }
  if (node.data.fileKind === 'web') {
    return { ok: false, error: 'Web nodes do not move the on-disk file; only the title changes' }
  }

  const url = canonicalFileUrl(node.data.url)
  if (!url) return { ok: false, error: 'This file node has no bound path yet' }
  const ref = resolveFileUrlRef(url, { goalId: node.goalId })
  if (!ref) return { ok: false, error: 'This file node path could not be resolved; please set the path again' }

  const oldAbs = ref.kind === 'absolute' ? ref.path : userAbsPath(ref.path)
  if (!oldAbs) return { ok: false, error: 'The file could not be located on disk' }

  const oldName = fileNameFromPath(url) || (oldAbs.split(/[\\/]/).pop() ?? '')
  const desiredName = options?.fileName
    ? options.fileName.trim().replace(/[\\/]/g, '_')
    : renameTitleToFileName(value, oldName)
  let newAbs = joinDir(oldAbs, desiredName)
  const willMove = normalizedPath(newAbs) !== normalizedPath(oldAbs)
  if (willMove) {
    try {
      const [oldStat, destStat] = await Promise.all([
        native().files.stat(oldAbs),
        native().files.stat(newAbs),
      ])
      const oldExists = oldStat.ok && oldStat.exists !== false
      const destExists = destStat.ok && destStat.exists !== false
      if (!oldExists) {
        // A concurrent sync may already have completed the same rename. If the destination exists,
        // adopt it instead of failing with a misleading "file is gone" error.
        if (!destExists) {
          return { ok: false, error: 'The file on disk no longer exists and cannot be renamed; please re-select the file' }
        }
      } else {
        if (destExists) newAbs = await uniqueTargetPath(newAbs)
        const moved = await native().files.move(oldAbs, newAbs)
        if (!moved.ok) {
          // Move raced with another sync: accept if the source is gone and the destination is now there.
          const [afterOld, afterDest] = await Promise.all([
            native().files.stat(oldAbs),
            native().files.stat(newAbs),
          ])
          const oldGone = !afterOld.ok || afterOld.exists === false
          const destThere = afterDest.ok && afterDest.exists !== false
          if (!(oldGone && destThere)) {
            return { ok: false, error: `Rename failed: could not move "${oldName}"${moved.error ? ': ' + moved.error : ''}` }
          }
        }
      }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Could not generate a new file name' }
    }
  }
  const newName = newAbs.split(/[\\/]/).pop() ?? desiredName

  // The `@files` manifest follows the rename; on failure move the file back, keeping disk and manifest in agreement
  if (parseAlias(url)?.alias === 'files') {
    const manifest = await readGoalFilesManifest(store, node.goalId)
    const parsed = parseAlias(url)
    const oldRel = (parsed?.rest ?? '').replace(/\\/g, '/')
    const oldBase = fileNameFromPath(url)
    const entry = manifest.files.find((f) => {
      const name = f.fileName.replace(/\\/g, '/').toLowerCase()
      return name === oldRel.toLowerCase() || name === oldBase.toLowerCase()
    })
    if (entry) {
      const dir = oldRel.includes('/') ? oldRel.slice(0, oldRel.lastIndexOf('/')) : ''
      const entryName = entry.fileName.replace(/\\/g, '/').includes('/')
        ? `${dir ? dir + '/' : ''}${newName}`
        : newName
      const next = {
        ...manifest,
        files: manifest.files.map((f) =>
          f === entry ? { ...f, fileName: entryName, originalName: newName } : f,
        ),
      }
      const written = await writeGoalFilesManifest(store, node.goalId, next)
      if (!written) {
        if (normalizedPath(newAbs) !== normalizedPath(oldAbs)) await native().files.move(newAbs, oldAbs)
        return { ok: false, error: 'Failed to update the file manifest; rename rolled back' }
      }
    }
  }

  const newUrl = isAbsolutePath(url) || !parseAlias(url) ? newAbs : aliasUrlOf(url, newName)
  /* When the URL already shows it is a structural file, do not write .exam.xml into the title even if the old node missed the viewer */
  const viewer =
    node.data.viewer ??
    (/\.exam\.xml$/i.test(newName) ? 'exam' : /\.lesson\.xml$/i.test(newName) ? 'classroom' : undefined)
  const newTitle =
    options?.displayTitle?.trim() ||
    titleForRenamedFile(newName, viewer)

  // All file cards pointing at the same real file swap url together; only the renamed card changes its title
  let state = getV4Graph(store)
  const warnings: string[] = []
  for (const rec of Object.values(state.nodes)) {
    if (rec.kind !== 'file') continue
    const data = (rec as NodeRecord<'file'>).data
    if (data.fileKind === 'web') continue
    const recRef = resolveFileUrlRef(data.url, { goalId: rec.goalId })
    const recAbs = recRef ? (recRef.kind === 'absolute' ? recRef.path : userAbsPath(recRef.path)) : null
    if (!recAbs || normalizedPath(recAbs) !== normalizedPath(oldAbs)) continue
    // The same file may be referenced by cards written differently (@files / absolute path): each keeps its original alias.
    const recNewUrl = isAbsolutePath(data.url) || !parseAlias(data.url) ? newAbs : aliasUrlOf(data.url, newName)
    const patch: NodePatch = {
      ...(rec.id === nodeId ? { title: newTitle } : {}),
      data: {
        url: recNewUrl,
        ...(rec.id === nodeId ? { titleCustomized: true } : {}),
      },
    }
    const r = updateNode(state, rec.id, patch)
    if (!r.ok) {
      /*
       * The file has already moved to newAbs; a later failure returning ok:false would let the caller
       * persist with the old store, so the node forever points at a nonexistent old path (the user
       * opens it to 'path problem, not found'). So only skip this one card and leave a trace; the move
       * already done must not be thrown away.
       */
      warnings.push(`File was renamed to "${newName}", but node ${rec.id} did not follow its path: ${r.error}`)
      continue
    }
    state = r.state
  }
  const patched = state.nodes[nodeId] as NodeRecord<'file'> | undefined
  const patchedRef = patched ? resolveFileUrlRef(patched.data.url, { goalId: patched.goalId }) : null
  const patchedAbs = patchedRef ? (patchedRef.kind === 'absolute' ? patchedRef.path : userAbsPath(patchedRef.path)) : ''
  if (!patchedAbs || normalizedPath(patchedAbs) !== normalizedPath(newAbs)) {
    // Even the renamed card did not catch up: the file has moved, and the caller must see the real error, not a fake success
    return {
      ok: false,
      error: `The file was moved to "${newAbs}", but the node path did not update (${warnings[0] ?? 'Node write was rejected'}); please re-select the file or fix the path manually`,
    }
  }

  let nextStore = commitGraphInStore(store, state)
  nextStore = patchLocalTabs(nextStore, nodeId, oldAbs, newAbs, newTitle)
  return { ok: true, store: nextStore, title: newTitle, url: newUrl, absPath: newAbs, ...(warnings.length ? { warnings } : {}) }
}

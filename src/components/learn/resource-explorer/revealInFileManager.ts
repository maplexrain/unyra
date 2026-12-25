/**
 * Disk-location derivation and reveal action for the resource explorer's right-click menu.
 *
 * Paths are derived from existing repo tools only (`userAbsPath`, projectView's directory
 * resolution, node `data.url` / `pathBound`); this module never assembles separators by hand
 * or writes `file://` URLs. The reveal itself goes through the existing `local:reveal` IPC
 * (`revealLocalFile`), which maps to `shell.showItemInFolder` on the main process: a concrete
 * file is selected, a directory is revealed inside its parent.
 */
import type { LearnStore } from '../../../learn/types'
import type { NodeRecord, ProjectData } from '../../../learn/v4/model'
import { resolveProjectRoot } from '../../../learn/v4/projectView'
import { goalDir, goalManifestPath, nodeFilePath } from '../../../learn/v4/paths'
import { userAbsPath } from '../../../lib/storage'
import { localPathOfFileNode } from '../../../learn/fileNodeCopy'
import { isAbsolutePath } from '../../../learn/pathAliases'
import { revealLocalFile } from '../../../lib/localFiles'

/** Absolute disk path for a goal row: its manifest file; the goal directory as a fallback. */
export function goalRevealPath(store: LearnStore, goalId: string): string | null {
  if (!store.goals.some((g) => g.id === goalId)) return null
  const manifest = userAbsPath(goalManifestPath(goalId))
  if (manifest) return manifest
  return userAbsPath(goalDir(goalId))
}

interface FileLikeData {
  fileKind?: 'local' | 'web'
  url?: string
  pathBound?: boolean
}

/** Absolute disk path a node row can point at; null when the node has no locatable file on disk. */
export function nodeRevealPath(store: LearnStore, node: NodeRecord): string | null {
  switch (node.kind) {
    case 'file': {
      const data = node.data as FileLikeData
      // Web sources and unbound empty shells have no disk copy to open.
      if (data.fileKind === 'web' || !data.url || data.pathBound === false) return null
      const abs = localPathOfFileNode(store, node as NodeRecord<'file'>)
      return abs && isAbsolutePath(abs) ? abs : null
    }
    case 'directory': {
      const data = node.data as ProjectData
      const entity = {
        id: node.id,
        goalId: node.goalId,
        title: node.title,
        path: data.path,
        pathKind: data.pathKind,
        createdAt: node.createdAt,
        updatedAt: node.updatedAt,
      }
      return resolveProjectRoot(store, entity as never)
    }
    case 'web':
      return null
    default:
      // Persisted node record: goals/{goalId}/nodes/{nodeId}.json (same target the workspace
      // "reveal node" uses for teaching docs and other persisted records).
      return userAbsPath(nodeFilePath(node.goalId, node.id))
  }
}

/** Reveal an absolute path in the system file manager; false when the channel rejects it. */
export async function revealDiskPath(path: string): Promise<boolean> {
  return revealLocalFile(path)
}

/** Asset judgment and node file paths: after V4 persistence there are no title directories / .node.json. */
import type { DocKind, LearnStore } from '../types'
import { nodeFilePath } from '../v4/paths'
import { userRel } from '../../lib/storage'
import { currentDocsUid } from './session'

const ASSET_DIRS = ['static', 'images', 'workspace', 'files'] as const
const STATIC_DIR = 'static'
const MANIFEST_FILE = 'manifest.json'

export function isAssetBinary(rel: string): boolean {
  const parts = rel.split('/')
  if (parts[parts.length - 1] === MANIFEST_FILE && parts[parts.length - 2] === STATIC_DIR) return false
  return parts.some((seg) => (ASSET_DIRS as readonly string[]).includes(seg))
}

/** Node file (V4 JSON) relative path under the user directory; for UI open/locate. */
export function nodeDocPath(
  store: LearnStore,
  nodeId: string,
  _target: { kind: DocKind | 'outline'; note?: string } = { kind: 'teaching' },
): string | null {
  const node = store.nodes[nodeId]
  return node ? nodeFilePath(node.goalId, node.id) : null
}

/** Node relative path under the data root (V4: goals/{goalId}/nodes/{nodeId}.json). */
export function nodeDocRel(
  store: LearnStore,
  nodeId: string,
  _target: { kind: DocKind | 'outline'; note?: string } = { kind: 'teaching' },
): string | null {
  const uid = currentDocsUid()
  const node = store.nodes[nodeId]
  if (!uid || !node) return null
  return userRel(uid, nodeFilePath(node.goalId, node.id))
}

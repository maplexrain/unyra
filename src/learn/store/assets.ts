/** 资源判定与节点文件路径：V4 落盘后不再有标题目录 / .node.json。 */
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

/** 节点文件（V4 JSON）在用户目录下的相对路径；UI 打开/定位用。 */
export function nodeDocPath(
  store: LearnStore,
  nodeId: string,
  _target: { kind: DocKind | 'outline'; note?: string } = { kind: 'teaching' },
): string | null {
  const node = store.nodes[nodeId]
  return node ? nodeFilePath(node.goalId, node.id) : null
}

/** 节点在数据根下的相对路径（V4：goals/{goalId}/nodes/{nodeId}.json）。 */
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

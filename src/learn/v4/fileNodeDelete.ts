/**
 * 删除文件节点时，连带删掉它在目标 `files/` 里的真实文件。
 *
 * 只处理托管区（`@files/…`）且没有别的文件节点引用同一路径的情况：
 * - `@workspace/…` 是用户自己的工作区，不归节点所有；
 * - 绝对路径 / 网页地址可能是外部文件，误删代价太高；
 * - 同一份文件被两张卡引用时，删一张卡不能把另一张卡的文件抽走。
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

function absOf(url: string, goalId: string, nodeId: string): string | null {
  const ref = resolveFileUrlRef(url, { goalId, nodeId })
  if (!ref) return null
  return ref.kind === 'absolute' ? ref.path : (userAbsPath(ref.path) ?? ref.path)
}

/** 是否还有别的文件节点引用同一个真实文件（含同 URL、同绝对路径两种写法）。 */
function referencedByOther(store: LearnStore, node: NodeRecord<'file'>): boolean {
  const selfUrl = canonicalKey(node.data.url)
  const selfAbs = absOf(node.data.url, node.goalId, node.id)
  const selfAbsKey = selfAbs ? selfAbs.replace(/\\/g, '/').toLowerCase() : ''
  for (const other of Object.values(store.nodes)) {
    if (other.id === node.id || other.kind !== 'file') continue
    const otherFile = other as NodeRecord<'file'>
    if (canonicalKey(otherFile.data.url) === selfUrl) return true
    if (!selfAbsKey) continue
    const otherAbs = absOf(otherFile.data.url, otherFile.goalId, otherFile.id)
    if (otherAbs && otherAbs.replace(/\\/g, '/').toLowerCase() === selfAbsKey) return true
  }
  return false
}

/**
 * 删除文件节点对应的真实文件。异步但不需要等待：节点已经从图里消失，
 * 磁盘清理失败最多留下一个孤儿文件，下次同名创建会按 manifest 让路。
 */
export async function deleteFileOfNode(store: LearnStore, node: NodeRecord): Promise<boolean> {
  if (node.kind !== 'file') return false
  const file = node as NodeRecord<'file'>
  if (file.data.fileKind === 'web') return false
  /* 早期文件节点没有 fileKind；只要不是网页，就按本地文件处理 */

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
    console.warn('[file] 删除节点文件失败：', fileName, err)
    return false
  }
}

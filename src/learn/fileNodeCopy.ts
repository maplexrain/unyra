/**
 * 文件节点的「副本自愈」：卡上写的是 `@files/{名}`，磁盘上却可能没有这个文件。
 *
 * 两种来路会缺副本：
 * - 旧版「生成节点」只写了卡、没有复制（或复制到了旧 `docs/{目标}/files`）；
 * - 用户手动清了目标 files 目录。
 *
 * 只要节点还留着 `sourcePath`，打开前就能从原文件补一份回来；补完顺带把卡上的
 * `url` 校正成实际文件名（哈希去重时可能换名）。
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

/** 文件 URL（`@files/…` / `@workspace/…` / 旧绝对路径）→ 磁盘绝对路径 */
export function localPathOfFileNode(_store: LearnStore, node: NodeRecord<'file'>): string | null {
  const ref = resolveFileUrlRef(node.data.url, { goalId: node.goalId, nodeId: node.id })
  if (!ref) return null
  if (ref.kind === 'absolute') return ref.path
  return userAbsPath(ref.path) ?? ref.path
}

/** 文件 URL 是否走目标 files 区：只有这个区能自动从 sourcePath 补副本 */
function filesRelOf(url: string): string | null {
  const canonical = canonicalFileUrl(url)
  return FILES_URL.test(canonical) ? canonical.replace(FILES_URL, '') : null
}

/**
 * 这条本地路径属于哪张文件卡？打开页签前用它补上 `fileNodeId`——
 * 少了这层，从资源管理器 / 关联跳转打开 `goals/{id}/files/x.pdf` 会变成一枚
 * 普通外部文件页签，PDF 便读不到节点上的标注与 OCR 缓存（看起来就是「缓存丢了」）。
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
  // 相对 `@files/…` 会在每个目标里指向不同副本：优先当前目标，避免拿别人的同名文件。
  const hit = hits.find((n) => n.goalId === store.activeGoalId) ?? hits[0]
  if (hit) return hit
  // 相对 `@files/{名}` 在多个目标里可能重名：先看当前目标，再退回唯一命中
  if (!key.includes('/')) {
    const sameName = nodes.filter((n) => normalizePath(n.data.url) === normalizePath('@files/' + key))
    return (
      sameName.find((n) => n.goalId === store.activeGoalId) ??
      (sameName.length === 1 ? sameName[0] : undefined)
    )
  }
  return undefined
}

/** 打开文件节点前的落点检查：缺副本就用 sourcePath 补，补不上返回可展示的原因 */
export async function ensureFileNodeCopy(
  store: LearnStore,
  node: NodeRecord<'file'>,
): Promise<FileNodeCopyResult> {
  const url = canonicalFileUrl(node.data.url)
  const ref = resolveFileUrlRef(url, { goalId: node.goalId, nodeId: node.id })
  if (!ref) return { error: '这个文件节点的路径解析不出来；路径失效了，请重新设置' }

  // 旧口径 / 手动声明的绝对文件：原样打开，只做存在性确认
  if (ref.kind === 'absolute') {
    try {
      const stat = await native().files.stat(ref.path)
      if (stat.ok && stat.exists !== false) return { store, absPath: ref.path }
      return { error: '这个路径上的文件已经不在了；请重新设置文件路径' }
    } catch {
      return { store, absPath: ref.path }
    }
  }

  const absPath = userAbsPath(ref.path) ?? ref.path
  const fileName = filesRelOf(url)

  /*
   * 先按解析后的真实磁盘路径做存在性确认。
   *
   * 不能只扫目标 files 的根目录：`@files/…` 从「只放一份副本」扩展成可带子目录后，
   * `@files/高等数学/上册/….pdf` 这种嵌套路径在根目录里永远找不到，会被误判成缺副本。
   */
  try {
    const stat = await native().files.stat(absPath)
    if (stat.ok && stat.exists !== false) return { store, absPath }
  } catch {
    return { store, absPath }
  }

  // 不是 `@files/…` 的别名只做存在性检查，没有「从 sourcePath 补副本」的语义
  if (fileName === null) {
    return { error: '这个文件节点指向的文件已经不在了；请重新设置路径' }
  }

  const dir = goalFilesDir(store, node.goalId)
  if (!dir) return { error: '找不到这个文件节点所属的目标目录' }

  const sourcePath = node.data.sourcePath?.trim()
  if (!sourcePath) {
    return { error: '这个文件节点的副本不在，也没有记录原文件路径；请从文件页签重新生成节点' }
  }
  const bytes = await readLocalFileBytes(sourcePath)
  if (!bytes.ok) {
    return { error: bytes.error ?? '原文件读不到了，无法补回副本' }
  }
  /*
   * 自动补副本统一落回 `@files/{文件名}` 平铺口径：旧数据里的嵌套 `@files/…`
   * 缺文件时没有原始相对目录可还原，至少保证「能打开」，并把卡上的 url 校正成实际落点。
   */
  const uploadName = fileNameFromPath(url) || fileNameOf(sourcePath) || 'file'
  const uploaded = await uploadGoalFileWithHash(store, node.goalId, {
    name: uploadName,
    data: bytes.bytes,
    mimeType: bytes.mime,
  })
  if ('error' in uploaded) return { error: `补回副本失败：${uploaded.error}` }

  let nextStore = store
  if (uploaded.url !== node.data.url) {
    const patched = updateFileNode(store, node.id, { url: uploaded.url })
    if ('error' in patched) return { error: patched.error }
    nextStore = patched.store
  }
  const nextAbs = userAbsPath(`${dir}/${uploaded.fileName}`) ?? `${dir}/${uploaded.fileName}`
  return { store: nextStore, absPath: nextAbs }
}

/**
 * 文件节点的「副本自愈」：卡上写的是 `files/{名}`，磁盘上却可能没有这个文件。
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
import { listUserDir, userAbsPath } from '../lib/storage'

export interface FileNodeCopy {
  store: LearnStore
  absPath: string
}

export type FileNodeCopyResult = FileNodeCopy | { error: string }

const ABS_PATH = /^[a-zA-Z]:[/\\]|^\//

function normalizePath(p: string): string {
  return p.trim().replace(/\\/g, '/').toLowerCase()
}

/** 节点副本应该落在哪：`files/{名}` → 目标 files 的绝对路径；旧绝对路径原样返回 */
export function localPathOfFileNode(store: LearnStore, node: NodeRecord<'file'>): string | null {
  const url = node.data.url
  if (ABS_PATH.test(url)) return url
  const dir = goalFilesDir(store, node.goalId)
  if (!dir) return null
  const fileName = url.replace(/^files\//, '')
  return userAbsPath(`${dir}/${fileName}`) ?? `${dir}/${fileName}`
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
      n.kind === 'file' && (n as NodeRecord<'file'>).data.fileKind === 'local',
  )
  const hit = nodes.find((n) => {
    if (normalizePath(n.data.url) === key) return true
    if (n.data.sourcePath && normalizePath(n.data.sourcePath) === key) return true
    const abs = localPathOfFileNode(store, n)
    return !!abs && normalizePath(abs) === key
  })
  if (hit) return hit
  // 相对 `files/{名}` 在多个目标里可能重名：先看当前目标，再退回唯一命中
  if (!key.includes('/')) {
    const sameName = nodes.filter((n) => normalizePath(n.data.url) === `files/${key}`)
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
  const url = node.data.url
  // 旧口径文件卡直接存绝对路径：原样打开，别把它拼进 goals/.../files/
  if (ABS_PATH.test(url)) return { store, absPath: url }

  const dir = goalFilesDir(store, node.goalId)
  if (!dir) return { error: '找不到这个文件节点所属的目标目录' }
  const fileName = url.replace(/^files\//, '')
  const absPath = userAbsPath(`${dir}/${fileName}`) ?? `${dir}/${fileName}`

  const entries = await listUserDir(dir)
  if (entries.some((e) => !e.dir && e.name === fileName)) return { store, absPath }

  const sourcePath = node.data.sourcePath?.trim()
  if (!sourcePath) {
    return { error: '这个文件节点的副本不在，也没有记录原文件路径；请从文件页签重新生成节点' }
  }
  const bytes = await readLocalFileBytes(sourcePath)
  if (!bytes.ok) {
    return { error: bytes.error ?? '原文件读不到了，无法补回副本' }
  }
  const uploaded = await uploadGoalFileWithHash(store, node.goalId, {
    name: fileName || fileNameOf(sourcePath) || 'file',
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

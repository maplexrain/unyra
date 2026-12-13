/**
 * 试卷文件的落盘与命名。
 *
 * 试卷不是节点里的 JSON，而是 `goals/{goalId}/files/*.exam.xml` 的真实文件；
 * 节点只保存 URL、轻量摘要（viewerMeta）与作答缓存（data.exam.attempts）。
 * 这里集中处理「文件名 → @files URL → 真写盘 → manifest 登记」，避免画布、
 * 出卷工具、迁移三处各写一套。
 */

import type { LearnStore } from '../types'
import type { NodeRecord } from './types'
import type { ExamPaper } from '../exam/xml'
import { EXAM_XML_EXT, serializeExamXml } from '../exam/xml'
import {
  arrayBufferToDataUrl,
  computeSha256,
  goalFilesDir,
  readGoalFilesManifest,
  writeGoalFilesManifest,
  type FileManifestEntry,
} from './fileOps'
import { writeUserBinary } from '../../lib/storage'

export function safeExamStem(raw: string): string {
  const noExt = raw.trim().replace(/\.exam\.xml$/i, '')
  const cleaned = noExt
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '')
    .replace(/[. ]+$/g, '')
    .trim()
  return (cleaned || '未命名试卷').slice(0, 72)
}

/** 出卷 / 迁移用文件名：标题 + 短随机尾巴，避免两卷同名互相覆盖。 */
export function newExamFileName(title: string, seed = Math.random().toString(36).slice(2, 8)): string {
  return `${safeExamStem(title)}-${seed}${EXAM_XML_EXT}`
}

export function examFileUrl(fileName: string): string {
  return `@files/${fileName}`
}

/** 从 `@files/…` URL 取 basename；不是目标 files 区返回 null（不碰工作区 / 外部文件）。 */
export function examFileNameOfUrl(url: string): string | null {
  if (!/^@files\//i.test(url)) return null
  const base = url.replace(/^@files\//i, '').split(/[\\/]/).pop() ?? ''
  return base && /\.exam\.xml$/i.test(base) ? base : null
}

/**
 * 把卷面写到节点 URL 指向的真实文件，并登记 manifest。
 *
 * 失败只记日志：节点已经先出现在画布上，下一次改卷 / 迁移还能重写；
 * 不能因为一次磁盘抖动把整次出卷回滚。
 */
export async function writeExamFile(
  store: LearnStore,
  node: NodeRecord<'file'>,
  paper: ExamPaper,
): Promise<boolean> {
  const fileName = examFileNameOfUrl(node.data.url)
  const dir = goalFilesDir(store, node.goalId)
  if (!fileName || !dir) {
    console.warn('[exam] 试卷文件路径不是目标 files 区，跳过落盘：', node.data.url)
    return false
  }

  const content = serializeExamXml(paper)
  const bytes = new TextEncoder().encode(content)
  const dataUrl = arrayBufferToDataUrl(bytes, 'application/xml')
  const ok = await writeUserBinary(`${dir}/${fileName}`, dataUrl)
  if (!ok) {
    console.warn('[exam] 试卷写入失败：', `${dir}/${fileName}`)
    return false
  }

  const manifest = await readGoalFilesManifest(store, node.goalId)
  const hash = await computeSha256(bytes)
  const entry: FileManifestEntry = {
    hash,
    fileName,
    originalName: fileName,
    size: bytes.byteLength,
    createdAt: Date.now(),
  }
  const files = manifest.files.some((f) => f.fileName.toLowerCase() === fileName.toLowerCase())
    ? manifest.files.map((f) => (f.fileName.toLowerCase() === fileName.toLowerCase() ? entry : f))
    : [...manifest.files, entry]
  await writeGoalFilesManifest(store, node.goalId, { version: 1, files })
  return true
}

/** 新建一份试卷文件（先写盘再建节点 / 或建节点后补写都能用）。 */
export async function createExamFile(
  store: LearnStore,
  goalId: string,
  title: string,
  paper: ExamPaper,
): Promise<{ fileName: string; url: string } | { error: string }> {
  const dir = goalFilesDir(store, goalId)
  if (!dir) return { error: '目标目录不存在' }
  const fileName = newExamFileName(title)
  const content = serializeExamXml(paper)
  const bytes = new TextEncoder().encode(content)
  const ok = await writeUserBinary(`${dir}/${fileName}`, arrayBufferToDataUrl(bytes, 'application/xml'))
  if (!ok) return { error: '写入试卷文件失败' }

  const manifest = await readGoalFilesManifest(store, goalId)
  const entry: FileManifestEntry = {
    hash: await computeSha256(bytes),
    fileName,
    originalName: fileName,
    size: bytes.byteLength,
    createdAt: Date.now(),
  }
  const written = await writeGoalFilesManifest(store, goalId, {
    version: 1,
    files: [...manifest.files, entry],
  })
  if (!written) return { error: '更新文件清单失败' }
  return { fileName, url: examFileUrl(fileName) }
}

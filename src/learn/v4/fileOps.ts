/**
 * 文件节点写工具：安全文件名 / 本地 URL 校验 / 目标 files 清单 / 上传去重。
 *
 * 只从 V4 节点推导目标目录，不再读写 `store.fileNodes` 或 `learn/layout`。
 */
import type { LearnStore } from '../types'
import { getNodesByKind } from './selectors'
import { FILES_DIR, goalFilesDir as v4GoalFilesDir } from './paths'
import { readUserJson, writeUserBinary, writeUserJson } from '../../lib/storage'
export function sanitizeFileName(raw: string): string {
  const base = raw.replace(/[\\/]/g, '/').split('/').pop() ?? 'file'
  const cleaned = base.replace(/[<>:"|?*\x00-\x1f]/g, '_').trim()
  return cleaned || 'file'
}

export function normalizeLocalFileUrl(raw: string): string {
  let s = raw.trim().replace(/\\/g, '/')
  const match = s.match(/(?:^|\/)(?:@?files)\/(.+)$/)
  if (match) s = match[1]
  return `@${FILES_DIR}/${sanitizeFileName(s)}`
}

export function isValidLocalFileUrl(url: string): boolean {
  if (!url || typeof url !== 'string') return false
  const norm = url.trim().replace(/\\/g, '/')
  if (norm.includes('..')) return false
  return norm.startsWith(`@${FILES_DIR}/`) || norm.startsWith(`${FILES_DIR}/`) || !norm.includes('/')
}

export function goalFilesDir(store: LearnStore, goalId: string): string | null {
  const goal = store.goals.find((g) => g.id === goalId)
  if (!goal) return null
  /*
   * 必须跟 V4 的落盘位置一致：`goals/{goalId}/files`。
   * 旧实现按目标标题拼 `docs/{标题}/files`，复制过去的 PDF 与拓扑卡里的
   * `@files/{名}` 根本不是同一个目录——资源管理器里看不到，节点也打不开。
   */
  return v4GoalFilesDir(goalId)
}

export interface FileManifestEntry {
  hash: string
  fileName: string
  originalName: string
  size: number
  createdAt: number
}

export interface FilesManifest {
  version: 1
  files: FileManifestEntry[]
}

export const FILES_MANIFEST_NAME = 'manifest.json'

export function goalFilesManifestRel(store: LearnStore, goalId: string): string | null {
  const dir = goalFilesDir(store, goalId)
  return dir ? `${dir}/${FILES_MANIFEST_NAME}` : null
}

export async function computeSha256(data: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  const hashBuf = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource)
  return Array.from(new Uint8Array(hashBuf)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function arrayBufferToDataUrl(data: ArrayBuffer | Uint8Array, mimeType = 'application/octet-stream'): string {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  let binary = ''
  const chunkSize = 8192
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + chunkSize, bytes.byteLength)) as unknown as number[])
  }
  // 落盘只认 base64 主体；`text/plain;charset=utf-8` 这类带参数的类型会让
  // 主进程的 data URL 校验失败，所以只保留 MIME 主类型。
  const mime = (mimeType.split(';')[0] || 'application/octet-stream').trim()
  return `data:${mime};base64,${btoa(binary)}`
}

export async function readGoalFilesManifest(store: LearnStore, goalId: string): Promise<FilesManifest> {
  const rel = goalFilesManifestRel(store, goalId)
  if (!rel) return { version: 1, files: [] }
  const manifest = await readUserJson<FilesManifest>(rel)
  return manifest && Array.isArray(manifest.files) ? { version: 1, files: manifest.files } : { version: 1, files: [] }
}

export async function writeGoalFilesManifest(store: LearnStore, goalId: string, manifest: FilesManifest): Promise<boolean> {
  const rel = goalFilesManifestRel(store, goalId)
  return rel ? writeUserJson(rel, manifest) : false
}

export interface UploadGoalFileResult {
  fileName: string
  url: string
  isDuplicate: boolean
  entry: FileManifestEntry
}

export async function uploadGoalFileWithHash(
  store: LearnStore,
  goalId: string,
  file: { name: string; data: ArrayBuffer | Uint8Array; mimeType?: string },
): Promise<UploadGoalFileResult | { error: string }> {
  const filesDir = goalFilesDir(store, goalId)
  if (!filesDir) return { error: '目标目录不存在' }
  const hash = await computeSha256(file.data)
  const manifest = await readGoalFilesManifest(store, goalId)
  const existing = manifest.files.find((f) => f.hash === hash)
  if (existing) return { fileName: existing.fileName, url: `@${FILES_DIR}/${existing.fileName}`, isDuplicate: true, entry: existing }

  const rawSafeName = sanitizeFileName(file.name)
  let targetFileName = rawSafeName
  if (manifest.files.some((f) => f.fileName.toLowerCase() === targetFileName.toLowerCase())) {
    const extMatch = rawSafeName.match(/\.([^.]+)$/)
    const ext = extMatch ? `.${extMatch[1]}` : ''
    const base = ext ? rawSafeName.slice(0, -ext.length) : rawSafeName
    targetFileName = `${base}_${hash.slice(0, 8)}${ext}`
  }
  const dataUrl = arrayBufferToDataUrl(file.data, file.mimeType || 'application/octet-stream')
  if (!(await writeUserBinary(`${filesDir}/${targetFileName}`, dataUrl))) return { error: '写入文件失败' }

  const entry: FileManifestEntry = {
    hash,
    fileName: targetFileName,
    originalName: file.name,
    size: (file.data as ArrayBuffer).byteLength ?? (file.data as Uint8Array).byteLength,
    createdAt: Date.now(),
  }
  await writeGoalFilesManifest(store, goalId, { version: 1, files: [...manifest.files, entry] })
  return { fileName: targetFileName, url: `@${FILES_DIR}/${targetFileName}`, isDuplicate: false, entry }
}

function uniqueFileName(desired: string, manifest: FilesManifest): string {
  const safe = sanitizeFileName(desired)
  const extMatch = safe.match(/(\.[^.]+)$/)
  const ext = extMatch ? extMatch[1] : ''
  const stem = ext ? safe.slice(0, -ext.length) : safe
  let name = safe
  let n = 2
  while (manifest.files.some((f) => f.fileName.toLowerCase() === name.toLowerCase())) {
    name = `${stem} (${n})${ext}`
    n++
  }
  return name
}

/**
 * 在目标 `files/` 下新建一个真实文件（不做内容去重，空文件也能各自独立存在）。
 * 文件名冲突自动加 `(2)`、`(3)`；返回可直接写进文件节点的 `@files/…` URL。
 */
export async function createGoalFile(
  store: LearnStore,
  goalId: string,
  desiredName: string,
  data: ArrayBuffer | Uint8Array,
  mimeType = 'application/octet-stream',
): Promise<{ fileName: string; url: string } | { error: string }> {
  const filesDir = goalFilesDir(store, goalId)
  if (!filesDir) return { error: '目标目录不存在' }
  const manifest = await readGoalFilesManifest(store, goalId)
  const targetFileName = uniqueFileName(desiredName, manifest)
  const dataUrl = arrayBufferToDataUrl(data, mimeType)
  if (!(await writeUserBinary(`${filesDir}/${targetFileName}`, dataUrl))) return { error: '写入文件失败' }
  const hash = await computeSha256(data)
  const entry: FileManifestEntry = {
    hash,
    fileName: targetFileName,
    originalName: sanitizeFileName(desiredName),
    size: data instanceof Uint8Array ? data.byteLength : data.byteLength,
    createdAt: Date.now(),
  }
  const ok = await writeGoalFilesManifest(store, goalId, { version: 1, files: [...manifest.files, entry] })
  if (!ok) return { error: '更新文件清单失败' }
  return { fileName: targetFileName, url: `@${FILES_DIR}/${targetFileName}` }
}

/** 新建文本文件：Markdown / txt / tex / html 等预设都走这里。 */
export async function createGoalTextFile(
  store: LearnStore,
  goalId: string,
  desiredName: string,
  content = '',
  mimeType = 'text/plain;charset=utf-8',
): Promise<{ fileName: string; url: string } | { error: string }> {
  const bytes = new TextEncoder().encode(content)
  return createGoalFile(store, goalId, desiredName, bytes, mimeType)
}

export function fileNodesOf(store: LearnStore, goalId: string): Array<{ id: string; title: string }> {
  return getNodesByKind(store, 'file').filter((n) => n.goalId === goalId)
}


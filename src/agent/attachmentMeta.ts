/**
 * Metadata-only attachment presentation shared by the role prompt, work inbound body and history.
 * Files sent through the temp-directory mechanism live under `@files/temp/<name>`; the model only
 * receives path / MIME / size / pixel dimensions and reads content on demand with tools.
 */
import type { MessageFile, MessageImage } from './types'

export function isTempAttachmentPath(path?: string): boolean {
  return typeof path === 'string' && /^@files\/temp\//i.test(path.trim())
}

export function isTempImage(image: MessageImage): boolean {
  return isTempAttachmentPath(image.path)
}

export function isTempFile(file: MessageFile): boolean {
  return isTempAttachmentPath(file.path)
}

export function formatByteSize(bytes: number | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`
}

/** One compact descriptor per attachment (no content, only metadata). */
export function attachmentMetaLines(
  images: readonly MessageImage[] | undefined,
  files: readonly MessageFile[] | undefined,
): string[] {
  const lines: string[] = []
  for (const img of images ?? []) {
    const parts = [img.name || img.id, img.mime || 'image', formatByteSize(img.bytes)]
    if (img.width && img.height) parts.push(`${img.width}×${img.height}`)
    parts.push(`path: ${img.path || img.rel}`)
    lines.push(`- image ${lines.length + 1}: ${parts.filter(Boolean).join(' · ')}`)
  }
  let fileIndex = 0
  for (const file of files ?? []) {
    fileIndex += 1
    const parts = [file.name, file.mime || '', formatByteSize(file.bytes)]
    if (file.width && file.height) parts.push(`${file.width}×${file.height}`)
    if (file.path) parts.push(`path: ${file.path}`)
    else if (file.rel) parts.push(`rel: ${file.rel}`)
    else if (file.binary) parts.push('binary')
    lines.push(`- file ${fileIndex}: ${parts.filter(Boolean).join(' · ')}`)
  }
  return lines
}

export function tempAttachmentToolHint(mode: 'role' | 'work', messageId?: string): string {
  const base =
    '附件保存在临时目录，内容没有直接挂载：读取文本/数据请调用 api.files.read(path)，查看图片或 PDF 请调用 api.see(path)。'
  if (mode === 'role' && messageId) {
    return `${base}需要交给工作层处理时也可以调用 api.work.send 并传 messageId="${messageId}"。`
  }
  return base
}
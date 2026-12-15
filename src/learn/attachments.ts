import type { MessageFile, MessageImage, PendingFile } from '../agent/types'
import type { AttachReadResult } from '../lib/native'
import { formatBytes } from './images'
import { extOf, typeOfExt } from './static'

/**
 * File attachments: hand a file to the super mentor.
 *
 * Three kinds go three ways; the criterion is **content**, not extension:
 * - Image: the original image channel (saved into the resource library, sent to the
 *   model as an image segment; the model must receive images);
 * - Text: body concatenated straight into this message (the model wants content, not
 *   its disk location);
 * - Binary: unreadable as text; tell the model only name and size — at least let it
 *   know "he attached an exe".
 *
 * Why not store text in the resource library like images: that needs a write to disk
 * then a read back, one extra round trip, and text is small anyway (cap see
 * ATTACH_MAX_CHARS). Images differ: they are bytes, and stuffing them into chat.json
 * slows every persist (see MessageImage in agent/types).
 */

/**
 * Max chars of a single text attachment brought into context.
 *
 * 60k chars ≈ 30k tokens: enough for one source file or a long article, without one
 * attachment eating half the context. The excess is truncated, and both UI and context
 * note "only the opening part was attached" — silent truncation makes the model
 * think the file is that short, and every later conclusion rests on half the material.
 */
export const ATTACH_MAX_CHARS = 60_000

/**
 * Max file attachments per message.
 *
 * Same order as images (6): beyond that, the user cannot count what they sent in the
 * row above the input box either, and there is only so much material the model can read
 * carefully at once.
 */
export const MAX_FILES = 6

/** Does this file name look like text (extension criterion; the content criterion runs after the main process reads it, see readAttach) */
export function isTextName(name: string): boolean {
  return typeOfExt(extOf(name)) === 'text'
}

/** The attachment's title line: the short explanation in context, with sequence number, file name, size, and the metadata path for locating it in the app */
export function attachHead(f: MessageFile, index = 1, total = 1): string {
  const prefix = total > 1 ? `附件 ${index}（共 ${total} 份）` : `附件 ${index}`
  const size = f.chars ? '共 ' + f.chars + ' 字' + (f.truncated ? '，只附上了开头一部分' : '') : formatBytes(f.bytes)
  const meta: string[] = [f.name]
  if (f.binary) meta.push(formatBytes(f.bytes) + '，二进制文件，没有文本内容')
  else meta.push(size)
  const loc = f.path || f.rel
  if (loc) meta.push('路径：' + loc)
  return `${prefix}：${meta.join(' · ')}`
}

/**
 * Fence: the delimiter must be longer than the longest backtick run in the body;
 * otherwise a code block in the body closes this fence early, and everything after it
 * ends up outside the fence.
 */
function fenceFor(text: string): string {
  let run = 0
  let best = 0
  for (const ch of text) {
    if (ch === '`') {
      run++
      if (run > best) best = run
    } else run = 0
  }
  return '`'.repeat(Math.max(3, best + 1))
}

/**
 * Concatenate attachments into one passage, appended after the user message body.
 *
 * This passage enters context **verbatim**, with clear sequence numbers and path
 * metadata, so the model can analyze by file location and open it in the app.
 */
export function fileBlock(files: MessageFile[], texts: Map<string, string>): string {
  const parts: string[] = []
  const total = files.length
  for (let i = 0; i < files.length; i++) {
    const f = files[i]
    const header = '【' + attachHead(f, i + 1, total) + '】'
    const text = f.uuid ? texts.get(f.uuid) : undefined
    if (!text) {
      parts.push(header)
      continue
    }
    const fence = fenceFor(text)
    const lang = extOf(f.name)
    parts.push(header + '\n' + fence + lang + '\n' + text + '\n' + fence)
  }
  return parts.length ? parts.join('\n\n') : ''
}

/** How many chars in the attachment go into context (for estimation) */
export function attachChars(files: MessageFile[]): number {
  return files.reduce((sum, f) => sum + (f.chars ?? 0), 0)
}

/**
 * Attachment metadata block (**role layer only**, no image bytes / file body).
 *
 * role is the communication and dispatch layer: it needs to know "what the user
 * attached, how heavy", but must not stuff a few MB image or a whole source file into
 * its own context — work is the one that actually reads content. When it needs
 * content, role forwards the original message (with attachment references) to work
 * via `api.work.send({ messageId })`.
 *
 * This block enters role's request verbatim, so the wording must say "not mounted"
 * clearly, to stop it pretending it has seen the image. `opts.messageId` is the
 * envelope id of the channel header (group chat `g-...`): this line appears only when
 * there are real attachments, so role can hand "which message" to work verbatim
 * instead of guessing a uuid.
 */
export function attachmentMetaBlock(
  images: MessageImage[],
  files: MessageFile[],
  opts?: { totalFiles?: number; messageId?: string },
): string {
  const totalFiles = opts?.totalFiles ?? files.length
  const parts: string[] = []
  images.forEach((img, i) => {
    const size = [img.mime, formatBytes(img.bytes), img.width && img.height ? `${img.width}×${img.height}` : '']
      .filter(Boolean)
      .join(' · ')
    parts.push(`【附件·图片 ${i + 1}：${img.name} · ${size}】`)
  })
  files.forEach((f, i) => {
    const size = f.binary
      ? `${formatBytes(f.bytes)}，二进制`
      : f.chars
        ? `共 ${f.chars} 字${f.truncated ? '（已截断）' : ''}`
        : formatBytes(f.bytes)
    const suffix = totalFiles > 1 ? `（文件 ${i + 1}/${totalFiles}）` : ''
    parts.push(`【附件·文件：${f.name} · ${size}${suffix}】`)
  })
  if (!parts.length) return ''
  // What the model sees is the channel header id (g-... in group chat), not the uuid inside the session message.
  // Writing this id straight into the attachment block is how role knows what work.send should reference.
  if (opts?.messageId) parts.unshift(`【原消息 id：${opts.messageId}（转给 work 时用这个）】`)
  parts.push(
    opts?.messageId
      ? '（以上只有附件元信息，图片字节与文件正文都没有挂进 role 的请求；需要读取内容时，用 `api.work.send({ messageId: "' +
          opts.messageId +
          '", text: "读取附件并…" })` 把原消息交给 work。）'
      : '（以上只有附件元信息，图片字节与文件正文都没有挂进 role 的请求；需要读取内容时，把带附件的原消息交给 work。）',
  )
  return parts.join('\n')
}

/* ---------- Collect attachments to send ---------- */

/** Truncate a text passage to the cap; return the truncated body and whether it was truncated */
function clip(text: string): { text: string; truncated: boolean } {
  if (text.length <= ATTACH_MAX_CHARS) return { text, truncated: false }
  return { text: text.slice(0, ATTACH_MAX_CHARS), truncated: true }
}

/**
 * A file dragged in / pasted in.
 *
 * Images are not read here — they go the PendingImage route (see agent/types): bytes
 * are handled by the image channel, and this only recognizes "things that can become
 * text". Read text with File.text(): the file is already in memory / on disk, the
 * browser can read it itself, no detour through the main process.
 */
export async function pendingFromFile(file: File): Promise<PendingFile> {
  const id = crypto.randomUUID()
  const name = file.name || '未命名文件'
  const path = typeof (file as { path?: unknown }).path === 'string' && (file as { path?: string }).path ? (file as { path?: string }).path : undefined
  if (file.type.startsWith('image/')) {
    return { id, name, bytes: file.size, image: file, path }
  }
  if (!isTextName(name)) return { id, name, bytes: file.size, binary: true, path }
  try {
    const raw = await file.text()
    const { text, truncated } = clip(raw)
    return { id, name, bytes: file.size, text, truncated, path }
  } catch {
    return { id, name, bytes: file.size, binary: true, path }
  }
}

/**
 * One chosen from the local file dialog (main process already read the content, see
 * readAttach).
 *
 * Images are restored to File here: the image channel takes a File (scale, fingerprint,
 * save all run on it, see saveStaticImage in learn/static). Decode the data URL itself,
 * do not go through fetch — the production CSP allows a short connect-src list, and
 * data: may not be in it.
 */
export function pendingFromRead(read: AttachReadResult, path: string): PendingFile | null {
  if (!read.ok || !read.name) return null
  const id = crypto.randomUUID()
  const bytes = read.bytes ?? 0
  if (read.kind === 'image' && read.dataUrl) {
    const file = dataUrlToFile(read.dataUrl, read.name)
    if (!file) return null
    return { id, name: read.name, bytes, path, image: file }
  }
  if (read.kind === 'text') {
    const { text, truncated } = clip(read.text ?? '')
    return { id, name: read.name, bytes, path, text, truncated: truncated || read.truncated === true }
  }
  return { id, name: read.name, bytes, path, binary: true }
}

/** data URL → File (image attachments only; null on decode failure) */
function dataUrlToFile(dataUrl: string, name: string): File | null {
  const comma = dataUrl.indexOf(',')
  if (comma < 0) return null
  const mime = dataUrl.slice(5, comma).split(';')[0] || 'image/png'
  try {
    const bin = atob(dataUrl.slice(comma + 1))
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return new File([bytes], name, { type: mime })
  } catch {
    return null
  }
}

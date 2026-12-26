/**
 * Attachment parsing for chat.send: turn the model's 'image/file URL' into a
 * MessageImage / MessageFile in the session.
 *
 * Only three sources are accepted (matching the API docs):
 * - `@files/<rel>` (current goal files area) or `moji:static/<rel>` (legacy read-only resource
 *   library): an image / file already stored for the goal;
 * - an absolute workspace path: collected as an image reference by image extension (bytes
 *   are not copied; it still points at the original file);
 * - http(s): fetch the bytes now and store as a normal image (size cap applies, see
 *   learn/agent/transfer).
 */
import type { MessageFile, MessageImage, PendingImage } from '../../agent/types'
import { transferFreePendingImages, transferPendingImages } from '../agent/transfer'
import type { LearnStore } from '../types'
import type { ChatAttachmentInput } from '../../agent/roleWork/types'
import { resolveStaticResource } from '../static/resolveRef'
import { mimeOfExt } from '../static'
import { resolveAliasUserRel } from '../pathAliases'

const IMAGE_EXT = /\.(png|jpg|jpeg|webp|gif|bmp|avif)$/i

function nameOf(path: string): string {
  const clean = path.split(/[?#]/)[0] ?? path
  const seg = clean.split(/[/\\]/).pop() ?? clean
  return decodeURIComponent(seg)
}

function relOf(item: ChatAttachmentInput): string | null {
  const raw = (item.image ?? item.file ?? '').trim()
  if (!raw) return null
  if (raw.startsWith('moji:static/')) return raw.slice('moji:static/'.length)
  return null
}

function mimeOfName(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  return mimeOfExt(ext)
}

export async function resolveChatAttachments(
  items: readonly (ChatAttachmentInput | string)[],
  io: { getLatest: () => LearnStore; set: (s: LearnStore) => void; goalId?: string },
): Promise<{ images?: MessageImage[]; files?: MessageFile[] } | { error: string }> {
  const images: MessageImage[] = []
  const files: MessageFile[] = []

  for (const rawItem of items) {
    const item: ChatAttachmentInput =
      typeof rawItem === 'string'
        ? /^(?:https?:|moji:static\/|@files\/)/i.test(rawItem) || IMAGE_EXT.test(rawItem)
          ? { image: rawItem }
          : { file: rawItem }
        : rawItem
    const raw = (item.image ?? item.file ?? '').trim()
    if (!raw) continue
    const isImage = Boolean(item.image) || IMAGE_EXT.test(raw)
    // External images may lack an extension (common on CDN signed URLs): let it pass here and check Content-Type after download.
    if (isImage && !IMAGE_EXT.test(raw) && !raw.startsWith('moji:static/') && !raw.startsWith('@files/') && !/^https?:/i.test(raw)) {
      return { error: 'Image attachments in chat.send require a recognizable image extension: ' + raw }
    }
    const name = item.name?.trim() || nameOf(raw)

    if (/^https?:/i.test(raw)) {
      if (!isImage) {
        return { error: 'External URL attachments in chat.send currently accept images only: ' + raw }
      }
      try {
        const res = await fetch(raw)
        if (!res.ok) return { error: 'Attachment download failed (HTTP ' + res.status + '): ' + raw }
        const blob = await res.blob()
        const type = blob.type || mimeOfName(name)
        if (!type.startsWith('image/')) {
          return { error: 'External URL attachment in chat.send is not an image: ' + raw }
        }
        const file = new File([blob], name, { type })
        const pending: PendingImage = {
          id: crypto.randomUUID(),
          name,
          bytes: blob.size,
          file,
          previewUrl: '',
        }
        // Free chat has no target directory: external images land in the user-level free/files; a role bound to a target writes into that goal's files area.
        const saved = io.goalId
          ? await transferPendingImages(io.getLatest, io.set, io.goalId, [pending])
          : await transferFreePendingImages([pending])
        if (saved.error) return { error: saved.error }
        images.push(...saved.images)
      } catch (err) {
        return { error: 'Attachment download failed: ' + (err instanceof Error ? err.message : raw) }
      }
      continue
    }

    if (raw.startsWith('@files/')) {
      if (!io.goalId) return { error: 'The @files alias needs an active goal: ' + raw }
      const rel = resolveAliasUserRel(raw, { goalId: io.goalId })
      if (!rel) return { error: 'This @files attachment cannot be resolved: ' + raw }
      if (isImage) {
        images.push({
          id: (rel.split('/').pop() ?? name).replace(/\.[^.]+$/, ''),
          rel,
          name,
          mime: item.mime ?? mimeOfName(name),
          bytes: item.bytes ?? 0,
        })
      } else {
        files.push({ name, bytes: item.bytes ?? 0, rel })
      }
      continue
    }

    if (raw.startsWith('moji:static/')) {
      const found = resolveStaticResource(io.getLatest(), raw, io.goalId)
      if (!found) return { error: 'Static resource referenced by chat.send is not in the resource library: ' + raw }
      const res = found.resource
      if (isImage) {
        images.push({
          id: res.uuid,
          rel: found.rel,
          name: item.name?.trim() || res.name,
          mime: item.mime ?? mimeOfExt(res.ext),
          bytes: item.bytes ?? res.bytes,
        })
      } else {
        files.push({ name: item.name?.trim() || res.name, bytes: item.bytes ?? res.bytes, uuid: res.uuid, rel: found.rel })
      }
      continue
    }

    if (!isImage) {
      files.push({ name, bytes: item.bytes ?? 0, path: raw })
      continue
    }

    const rel = relOf(item) ?? raw.replace(/^[A-Za-z]:[/\\]/, '').replace(/\\/g, '/')
    const id = rel.split('/').pop()?.replace(/\.[^.]+$/, '') || crypto.randomUUID()
    images.push({
      id,
      rel,
      name,
      mime: item.mime ?? mimeOfName(name),
      bytes: item.bytes ?? 0,
    })
  }

  return {
    ...(images.length ? { images } : {}),
    ...(files.length ? { files } : {}),
  }
}

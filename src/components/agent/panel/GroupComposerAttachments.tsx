/**
 * The pending-attachment row above the group composer: image thumbnails + file chips.
 *
 * Same look as the private chat composer's attachment row (same ImageThumb / FileChip
 * components); state lives in useGroupAttachments instead — group chats have no private-chat
 * draft or conversation history.
 */
import type { PendingFile, PendingImage } from '../../../agent/types'
import { FileChip, ImageThumb } from './Images'

export function GroupComposerAttachments({
  images,
  files,
  onOpenImage,
  onRemoveImage,
  onRemoveFile,
}: {
  images: PendingImage[]
  files: PendingFile[]
  onOpenImage: (image: PendingImage) => void
  onRemoveImage: (id: string) => void
  onRemoveFile: (id: string) => void
}) {
  if (!images.length && !files.length) return null
  return (
    <div data-group-composer-attachments className="flex flex-wrap items-center gap-1.5 px-3 pt-2">
      {images.map((img) => (
        <ImageThumb key={img.id} image={img} onOpen={() => onOpenImage(img)} onRemove={() => onRemoveImage(img.id)} />
      ))}
      {files.map((file) => (
        <FileChip key={file.id} file={file} onRemove={() => onRemoveFile(file.id)} />
      ))}
    </div>
  )
}

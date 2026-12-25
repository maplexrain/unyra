/**
 * Pending attachments for the group composer: images go through PendingImage (bytes + preview
 * URL), other files through PendingFile (text / binary); on send the group bridge re-stores
 * them into the target resource library.
 *
 * Same discipline as the private-chat useComposer attachment segment: **in memory only**, written
 * to disk at the moment they are sent. Its own file because the group composer is not a Composer
 * (no conversation history or model-menu state).
 */
import { useEffect, useRef, useState } from 'react'
import type { PendingFile, PendingImage } from '../../../agent/types'
import { MAX_FILES, pendingFromFile, pendingFromRead } from '../../../learn/attachments'
import { MAX_IMAGES, MAX_SOURCE_BYTES, makePendingImage, releasePending } from '../../../learn/images'
import { native } from '../../../lib/native'
import { t } from '../../../i18n'

export interface GroupAttachmentsApi {
  images: PendingImage[]
  files: PendingFile[]
  /** Image pasted from the clipboard (attachment only; the file name is not stuffed into the composer) */
  pasteImages: (e: React.ClipboardEvent) => void
  /** A batch of files dragged in from outside */
  addDropped: (list: File[]) => Promise<void>
  /** Pick files via the system dialog (image / text / binary all decided by readAttach) */
  pickAttachment: () => Promise<void>
  removeImage: (id: string) => void
  removeFile: (id: string) => void
  /** Clear pending attachments and release preview object URLs */
  clearAttachments: () => void
  hasAttachments: boolean
}

export function useGroupAttachments({
  onNotice,
}: {
  onNotice: (message: string) => void
}): GroupAttachmentsApi {
  const [images, setImages] = useState<PendingImage[]>([])
  const [files, setFiles] = useState<PendingFile[]>([])

  const addImages = (list: File[]): void => {
    const pics = list.filter((f) => f.type.startsWith('image/'))
    if (!pics.length) return
    const room = MAX_IMAGES - images.length
    if (room <= 0) {
      onNotice(t('At most {0} images per message', MAX_IMAGES))
      return
    }
    if (pics.length > room) onNotice(t('At most {0} images — the extras were not added', MAX_IMAGES))
    const added: PendingImage[] = []
    for (const [i, file] of pics.slice(0, room).entries()) {
      if (file.size > MAX_SOURCE_BYTES) {
        onNotice(t('"{0}" is over 12MB and was not added', file.name || t('Pasted image')))
        continue
      }
      added.push(makePendingImage(file, images.length + i))
    }
    if (added.length) setImages((prev) => [...prev, ...added])
  }

  /** Take in a batch of newly arrived files: images merge into the image channel, the rest into the file list */
  const addPendingFiles = (list: PendingFile[]): void => {
    if (!list.length) return
    const pics = list.filter((p) => p.image).map((p) => p.image as File)
    if (pics.length) addImages(pics)
    const docs = list.filter((p) => !p.image)
    if (!docs.length) return
    const room = MAX_FILES - files.length
    if (room <= 0) {
      onNotice(t('At most {0} file attachments per message', MAX_FILES))
      return
    }
    if (docs.length > room) onNotice(t('At most {0} file attachments — the extras were not added', MAX_FILES))
    setFiles((prev) => [...prev, ...docs.slice(0, room)])
  }

  const pasteImages = (e: React.ClipboardEvent): void => {
    const data = e.clipboardData
    if (!data) return
    const dropped = [...data.items]
      .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
      .map((it) => it.getAsFile())
      .filter((f): f is File => !!f)
    if (!dropped.length) return
    e.preventDefault()
    addImages(dropped)
  }

  const addDropped = async (list: File[]): Promise<void> => {
    const pending: PendingFile[] = []
    for (const file of list) pending.push(await pendingFromFile(file))
    addPendingFiles(pending)
  }

  const pickAttachment = async (): Promise<void> => {
    const res = await native().local.pickAttach()
    if (!res.ok || !res.paths?.length) return
    const pending: PendingFile[] = []
    for (const path of res.paths) {
      const read = await native().local.readAttach(path)
      if (!read.ok) {
        onNotice(t('「{0}」{1}', path.split(/[\\/]/).pop() ?? '', read.error ?? t('Failed to read')))
        continue
      }
      const item = pendingFromRead(read, path)
      if (item) pending.push(item)
    }
    addPendingFiles(pending)
  }

  const removeImage = (id: string): void => {
    setImages((prev) => {
      releasePending(prev.filter((img) => img.id === id))
      return prev.filter((img) => img.id !== id)
    })
  }

  const removeFile = (id: string): void => {
    setFiles((prev) => prev.filter((f) => f.id !== id))
  }

  const clearAttachments = (): void => {
    releasePending(images)
    setImages([])
    setFiles([])
  }

  const pendingRef = useRef<PendingImage[]>([])
  useEffect(() => {
    pendingRef.current = images
  })
  useEffect(
    () => () => {
      releasePending(pendingRef.current)
    },
    [],
  )

  return {
    images,
    files,
    pasteImages,
    addDropped,
    pickAttachment,
    removeImage,
    removeFile,
    clearAttachments,
    hasAttachments: images.length > 0 || files.length > 0,
  }
}

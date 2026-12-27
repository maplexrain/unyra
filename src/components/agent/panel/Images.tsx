/**
 * Image attachments: from the 'thumbnail not sent yet' to 'the one in the bubble' to 'open
 * the large image'.
 *
 * The two sources converge here: ones already stored in the resource library are read from
 * disk cache by reference (useImageUrl); ones still in memory use the object URL created
 * when pasted. Their backdrop, Esc and click-to-close all go through the same LightboxFrame,
 * written once.
 */

import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ExternalLink, FileText, X } from 'lucide-react'
import type { MessageFile, MessageImage, PendingFile, PendingImage } from '../../../agent/types'
import {
  cachedImageUrl,
  formatBytes,
  loadImageData,
  subscribeImages,
} from '../../../learn/images'
import { t } from '../../../i18n'

/* ---------- Image attachments ---------- */

/**
 * Extract an attachment's data URL.
 *
 * Image bytes are on disk; reading is async. Here the cached one is given first (in most
 * cases it is there on the first frame — a just-pasted image enters the cache when saved);
 * if absent, read it, then subscribeImages notifies every component waiting on that image to
 * repaint.
 */
export function useImageUrl(image: MessageImage): string | null {
  const [url, setUrl] = useState(() => cachedImageUrl(image))
  useEffect(() => {
    const sync = () => {
      const hit = cachedImageUrl(image)
      if (hit) setUrl(hit)
    }
    sync()
    const off = subscribeImages(sync)
    void loadImageData(image).then(sync)
    return off
  }, [image])
  return url
}

/** Placeholder while the image loads: a frosted block, same look as the content skeleton */
export function ThumbPlaceholder({ className = '' }: { className?: string }) {
  return <div className={`moji-skeleton ${className}`} aria-hidden="true" />
}

/**
 * Thumbnails in the row above the composer.
 *
 * Click one to see the large image (when the image is small, opening it is the only way to
 * check what it shows); the × in the top-right removes it — that is the whole action for
 * managing an attachment.
 */
export function ImageThumb({
  image,
  onOpen,
  onRemove,
}: {
  image: PendingImage
  onOpen: () => void
  onRemove: () => void
}) {
  // Not persisted yet, no disk cache to look up: use the object URL created when pasted.
  const url = image.previewUrl
  return (
    <div className="group relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-line bg-paper">
      <button
        type="button"
        onClick={onOpen}
        title={`${image.name} · ${formatBytes(image.bytes)}`}
        className="block h-full w-full"
      >
        {url ? (
          <img src={url} alt={image.name} className="h-full w-full object-cover" draggable={false} />
        ) : (
          <ThumbPlaceholder className="h-full w-full" />
        )}
      </button>
      <button
        type="button"
        onClick={onRemove}
        title={t('Remove this image')}
        className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-ink/70 text-paper opacity-0 transition group-hover:opacity-100 hover:bg-seal"
      >
        <X size={10} />
      </button>
    </div>
  )
}

/** Attachment in the bubble: slightly larger than the composer's; tapping it opens the same lightbox */
/**
 * Pending file attachment: a name + size + remove button.
 *
 * No thumbnail (plain text has nothing to see) and no path shown — the filename is
 * what the user recognizes; a full path is too long and just noise (it lives in the
 * title, available when they want it).
 */
export function FileChip({ file, onRemove }: { file: PendingFile; onRemove: () => void }) {
  const note = file.binary
    ? t('{0} · binary', formatBytes(file.bytes))
    : file.truncated
      ? t('Truncated · about {0} bytes', file.bytes.toLocaleString())
      : formatBytes(file.bytes)
  return (
    <div
      title={file.path ?? file.name}
      className="group flex h-[52px] w-[168px] shrink-0 items-center gap-1.5 rounded-lg border border-line bg-paper px-2"
    >
      <FileText size={15} className="shrink-0 text-ink-faint" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[11.5px] text-ink">{file.name}</span>
        <span className="block truncate text-[10px] text-ink-faint">{note}</span>
      </span>
      <button
        type="button"
        title={t('Remove')}
        onClick={onRemove}
        className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-faint opacity-0 transition hover:bg-line/70 hover:text-ink group-hover:opacity-100"
      >
        <X size={11} />
      </button>
    </div>
  )
}

export function BubbleImage({ image, onOpen }: { image: MessageImage; onOpen: () => void }) {
  const url = useImageUrl(image)
  return (
    <button
      type="button"
      onClick={onOpen}
      title={`${image.name} · ${formatBytes(image.bytes)}`}
      className="h-24 w-24 overflow-hidden rounded-xl border border-line bg-paper transition hover:border-seal/50"
    >
      {url ? (
        <img src={url} alt={image.name} className="h-full w-full object-cover" draggable={false} />
      ) : (
        <ThumbPlaceholder className="h-full w-full" />
      )}
    </button>
  )
}

/**
 * Echo of an external file attachment in the bubble: shows name and size/char count;
 * opens in a tab on click.
 */
export function BubbleFile({ file, onOpen }: { file: MessageFile; onOpen: () => void }) {
  const note = file.binary
    ? t('{0} · binary', formatBytes(file.bytes))
    : file.chars
      ? `${formatBytes(file.bytes)} · ${t('{0} chars total', file.chars.toLocaleString())}`
      : formatBytes(file.bytes)

  return (
    <button
      type="button"
      onClick={onOpen}
      title={
        file.path
          ? t('Click to open local file in a tab:\n{0}', file.path)
          : t('Click to open "{0}" in a tab', file.name)
      }
      className="group/file flex max-w-[280px] items-center gap-2.5 rounded-xl border border-line bg-card/85 px-3 py-2 text-left transition-all hover:border-seal/45 hover:bg-card active:scale-[0.98]"
    >
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-seal/10 text-seal transition group-hover/file:bg-seal/15">
        <FileText size={16} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[12px] font-medium text-ink transition group-hover/file:text-seal-deep">
          {file.name}
        </div>
        <div className="truncate text-[10.5px] text-ink-faint">
          {note}
          {file.truncated ? t('(truncated)') : ''}
        </div>
      </div>
      <ExternalLink
        size={13}
        className="shrink-0 text-ink-faint opacity-50 transition group-hover/file:text-seal group-hover/file:opacity-100"
      />
    </button>
  )
}

/**
 * Lightbox.
 *
 * Drawn in-house instead of delegating to the system image viewer: pasted images
 * often just need to be read more clearly, and jumping out and back leaves the
 * unsent composer draft hanging. The backdrop is a mask, not plain black — it is a
 * layer over the app, not another app.
 */
/**
 * The lightbox body: a preview window over the app, whatever is inside it.
 *
 * Split out because the content comes from three sources — images already stored in
 * the library (read from the disk cache by reference), images not yet sent (object
 * URLs from the composer) and clips (streamed). The mask, Esc, and click-outside-close
 * are written once; each caller only brings its own stage and its own pill text.
 */
export function LightboxFrame({
  kind = 'image',
  name,
  detail,
  hint,
  onClose,
  children,
}: {
  /** What the stage holds; also the `data-lightbox` value, for tests and shells */
  kind?: 'image' | 'video'
  name: string
  /** Small print beside the name: dimensions · size */
  detail?: ReactNode
  hint?: string
  onClose: () => void
  children: ReactNode
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const frame = (
    <div
      data-lightbox={kind}
      className="no-print moji-fade-in fixed inset-0 z-[80] flex flex-col items-center justify-center gap-3 bg-mask/75 p-8 backdrop-blur-[2px]"
      onClick={onClose}
    >
      {children}
      <div className="flex items-center gap-2 rounded-full bg-card/95 px-3 py-1 text-[11px] text-ink-soft">
        <span className="max-w-[46vw] truncate">{name}</span>
        {detail ? <span className="text-ink-faint">{detail}</span> : null}
        <span className="text-ink-faint">{hint ?? t('Click anywhere to close')}</span>
      </div>
    </div>
  )
  /**
   * Must be mounted on body: a chain of overflow-hidden, transform, and backdrop-filter
   * in the message stream/panels turns position:fixed into ancestor-relative positioning,
   * so the lightbox gets clipped by the chat area's crop edge. The preview is a layer
   * over the app, not part of any message's DOM.
   */
  return typeof document === 'undefined' ? frame : createPortal(frame, document.body)
}

/** Attachment already in the library (the one in the message bubble): fetch bytes by reference */
export function ImageLightbox({ image, onClose }: { image: MessageImage; onClose: () => void }) {
  const url = useImageUrl(image)
  return (
    <LightboxFrame
      name={image.name}
      detail={
        <>
          {image.width && image.height ? `${image.width}×${image.height} · ` : ''}
          {formatBytes(image.bytes)}
        </>
      }
      onClose={onClose}
    >
      {url ? (
        <img
          src={url}
          alt={image.name}
          className="max-h-[80vh] max-w-[90vw] rounded-xl border border-line bg-card object-contain shadow-[0_24px_64px_rgba(0,0,0,0.45)]"
          draggable={false}
        />
      ) : (
        <ThumbPlaceholder className="h-[40vh] w-[60vw] rounded-xl" />
      )}
    </LightboxFrame>
  )
}

/** Attachment not yet sent (the one in the composer): use the in-memory object URL directly */
export function PendingLightbox({ image, onClose }: { image: PendingImage; onClose: () => void }) {
  return (
    <LightboxFrame name={image.name} detail={formatBytes(image.bytes)} onClose={onClose}>
      {image.previewUrl ? (
        <img
          src={image.previewUrl}
          alt={image.name}
          className="max-h-[80vh] max-w-[90vw] rounded-xl border border-line bg-card object-contain shadow-[0_24px_64px_rgba(0,0,0,0.45)]"
          draggable={false}
        />
      ) : (
        <ThumbPlaceholder className="h-[40vh] w-[60vw] rounded-xl" />
      )}
    </LightboxFrame>
  )
}

/* The two paired actions that create and place images live in learn/images (this file exports only what is visible: components) */

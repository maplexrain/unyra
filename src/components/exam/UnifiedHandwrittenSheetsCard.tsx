import { forwardRef, useState } from 'react'
import {
  Camera,
  FileImage,
  ImagePlus,
  Loader2,
  RotateCw,
  Smartphone,
  Trash2,
  ZoomIn,
} from 'lucide-react'
import { requestDeviceFile } from '../../lib/lanSync'
import { readLocalImage } from '../../lib/localFiles'
import HandwrittenImagePreview from './HandwrittenImagePreview'
import { t } from '../../i18n'

interface Props {
  images: string[]
  onAddImage: (img: string) => void
  onUpdateImage: (index: number, newImg: string) => void
  onRemoveImage: (index: number) => void
  onPreviewImage: (src: string) => void
  onOpenLan?: () => void
}

/**
 * Rotate the image 90° clockwise and return the new data URL.
 */
async function rotateImage90(src: string): Promise<string> {
  let targetSrc = src
  if (!src.startsWith('data:')) {
    const loaded = await readLocalImage(src).catch(() => null)
    if (loaded) targetSrc = loaded
  }

  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = img.height
      canvas.height = img.width
      const ctx = canvas.getContext('2d')
      if (!ctx) return resolve(src)
      ctx.translate(canvas.width / 2, canvas.height / 2)
      ctx.rotate((90 * Math.PI) / 180)
      ctx.drawImage(img, -img.width / 2, -img.height / 2)
      resolve(canvas.toDataURL('image/jpeg', 0.92))
    }
    img.onerror = () => resolve(src)
    img.src = targetSrc
  })
}

/**
 * Unified handwritten answer-sheet upload card:
 * sits at the top of the answer sheet; supports taking photos by phone scan-code and selecting
 * multiple answer-sheet / answer-card photos locally; supports clockwise rotation to fix
 * orientation; after submission the AI tutor reviews and crops them onto questions personally.
 */
const UnifiedHandwrittenSheetsCard = forwardRef<HTMLDivElement, Props>(function UnifiedHandwrittenSheetsCard(
  { images, onAddImage, onUpdateImage, onRemoveImage, onPreviewImage, onOpenLan: _onOpenLan },
  ref,
) {
  const [snapping, setSnapping] = useState(false)
  const [rotatingIndex, setRotatingIndex] = useState<number | null>(null)

  const handleMobileSnap = async () => {
    setSnapping(true)
    try {
      const res = await requestDeviceFile({
        prompt: t('Photograph page {0} of your handwritten answers', images.length + 1),
        accept: 'image/*',
      })
      if (res.ok && res.file) {
        onAddImage(res.file.path)
      }
    } finally {
      setSnapping(false)
    }
  }

  const handleLocalFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (!files || files.length === 0) return

    Array.from(files).forEach((file) => {
      const reader = new FileReader()
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          onAddImage(reader.result)
        }
      }
      reader.readAsDataURL(file)
    })

    e.target.value = ''
  }

  const handleRotate = async (idx: number) => {
    if (rotatingIndex !== null) return
    setRotatingIndex(idx)
    try {
      const rotated = await rotateImage90(images[idx])
      onUpdateImage(idx, rotated)
    } finally {
      setRotatingIndex(null)
    }
  }

  return (
    <div
      ref={ref}
      className="rounded-lg border border-line-strong/80 bg-card p-3.5 shadow-2xs transition-colors scroll-mt-14"
    >
      {/* Header title and description */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/40 pb-2.5">
        <div className="flex items-center gap-2">
          <div className="flex h-6 w-6 items-center justify-center rounded bg-seal/10 text-seal">
            <FileImage size={14} />
          </div>
          <div>
            <h3 className="text-[13px] font-bold text-ink-strong">{t('Handwritten answer upload')}</h3>
            <p className="text-[11px] text-ink-faint">
              {t('Upload answer photos for handwritten responses (multiple sheets allowed, e.g. page 1, page 2)')}
            </p>
          </div>
        </div>

        {/* Right action button group */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleMobileSnap}
            disabled={snapping}
            className="flex items-center gap-1.5 rounded-md border border-seal/40 bg-seal/10 hover:bg-seal/15 px-2.5 py-1 text-[11.5px] font-semibold text-seal-deep transition cursor-pointer disabled:opacity-50"
          >
            {snapping ? (
              <>
                <Loader2 size={12} className="animate-spin" />
                <span>{t('Waiting for phone photo…')}</span>
              </>
            ) : (
              <>
                <Camera size={12} />
                <span>{t('Scan with phone to photograph')}</span>
              </>
            )}
          </button>

          <label className="flex items-center gap-1 rounded-md border border-line bg-paper/60 hover:bg-line/50 px-2.5 py-1 text-[11.5px] font-medium text-ink-soft hover:text-ink transition cursor-pointer">
            <ImagePlus size={12} />
            <span>{t('Upload photo locally')}</span>
            <input
              type="file"
              multiple
              accept="image/*"
              className="sr-only"
              onChange={handleLocalFiles}
            />
          </label>
        </div>
      </div>

      {/* Answer-sheet thumbnail display list */}
      {images.length > 0 ? (
        <div className="mt-3">
          <div className="flex flex-wrap gap-2.5">
            {images.map((img, idx) => (
              <div
                key={idx}
                className="group relative flex w-36 flex-col overflow-hidden rounded-md border border-line/70 bg-paper/40 p-1.5 transition hover:border-seal/50 hover:shadow-2xs"
              >
                <div
                  className="relative flex h-24 w-full items-center justify-center overflow-hidden rounded bg-paper cursor-zoom-in"
                  onClick={() => onPreviewImage(img)}
                >
                  <HandwrittenImagePreview
                    src={img}
                    alt={t('Answer sheet page {0}', idx + 1)}
                    showZoomIcon={false}
                    className="h-full w-full object-contain"
                  />
                  <div className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 group-hover:opacity-100 transition text-white">
                    <ZoomIn size={14} />
                  </div>
                </div>

                <div className="mt-1.5 flex items-center justify-between px-0.5 text-[11px]">
                  <span className="font-medium text-ink-soft">{t('Answer sheet {0}', idx + 1)}</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={rotatingIndex === idx}
                      onClick={(e) => {
                        e.stopPropagation()
                        handleRotate(idx)
                      }}
                      title={t('Rotate 90° clockwise')}
                      className="rounded p-0.5 text-ink-faint hover:text-seal transition cursor-pointer disabled:opacity-50"
                    >
                      <RotateCw size={12} className={rotatingIndex === idx ? 'animate-spin' : ''} />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        onRemoveImage(idx)
                      }}
                      title={t('Remove this answer sheet')}
                      className="rounded p-0.5 text-ink-faint hover:text-rose-600 transition cursor-pointer"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-2.5 flex items-center gap-1.5 text-[10.5px] text-ink-faint">
            <Smartphone size={11} className="text-seal" />
            <span>
              {t(
                'Uploaded {0} answer photos. Click ↻ to rotate tilted photos; after submission the tutor grades and crops them—check completeness before submitting.',
                images.length,
              )}
            </span>
          </div>
        </div>
      ) : (
        <div className="mt-2.5 rounded border border-dashed border-line/60 bg-paper/20 px-3 py-2 text-[11px] text-ink-faint">
          <span>
            {t(
              '💡 Tip: no photos needed for typed or multiple-choice answers; if you write on paper or an answer sheet, photograph and upload here anytime; the tutor reviews after submission.',
            )}
          </span>
        </div>
      )}
    </div>
  )
})

export default UnifiedHandwrittenSheetsCard

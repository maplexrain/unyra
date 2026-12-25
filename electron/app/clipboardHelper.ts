/**
 * Safely writes screenshot Base64 data to the native system clipboard.
 * Supports both the modern Electron Async ClipboardItem spec (producing standard system clipboard
 * formats such as PNG, DIB, and bitmap) and the legacy writeImage API.
 */
import { clipboard, ClipboardItem, nativeImage } from 'electron'
import { t } from '../i18n'

export async function copyDataUrlToClipboard(dataUrl: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const base64Data = dataUrl.replace(/^data:image\/\w+;base64,/, '')
    const buffer = Buffer.from(base64Data, 'base64')

    // 1. Prefer the modern Electron / standard ClipboardItem API (full system clipboard formats: PNG, DIB, Bitmap)
    if (typeof ClipboardItem !== 'undefined' && clipboard && typeof clipboard.write === 'function') {
      try {
        const blob = new Blob([buffer], { type: 'image/png' })
        const item = new ClipboardItem({ 'image/png': blob })
        await clipboard.write([item])
        return { ok: true }
      } catch (err) {
        console.warn('[Clipboard] ClipboardItem write error, fallback to legacy writeImage:', err)
      }
    }

    // 2. Fall back to the legacy Electron writeImage API
    const clip = clipboard as unknown as { writeImage?: (img: unknown) => void } | undefined
    if (clip && typeof clip.writeImage === 'function') {
      const img = nativeImage?.createFromDataURL?.(dataUrl)
      if (img) {
        clip.writeImage(img)
      }
      return { ok: true }
    }

    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : t('Failed to write clipboard') }
  }
}

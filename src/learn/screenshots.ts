/**
 * Persistence for document-area screenshots (api.ui.screenshot): store the PNG captured by
 * the main process into the goal's single `files/` area.
 *
 * Screenshots are ordinary local images now: they live beside the goal's other files, are
 * referenced as `![caption](@files/<fileName>)`, and are visible in the file explorer without a
 * second asset library or a UUID sidecar.
 */
import type { MessageImage } from '../agent/types'
import type { LearnStore } from './types'
import { saveGoalImage } from './fileAssets'

export type SaveScreenshotResult =
  | { ok: true; image: MessageImage; url: string }
  | { ok: false; error: string }

/** data URL → bytes; a screenshot is always image/png (capturePage output) */
function dataUrlBytes(dataUrl: string): Uint8Array | null {
  const comma = dataUrl.indexOf(',')
  if (!dataUrl.startsWith('data:image/') || comma < 0) return null
  try {
    const raw = atob(dataUrl.slice(comma + 1))
    const bytes = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
    return bytes
  } catch {
    return null
  }
}

/** A blank document yields only a few KB: below this it is most likely a white image, and warning beats saving it */
const MIN_PNG_BYTES = 1200

export async function saveScreenshot(
  getLatest: () => LearnStore,
  set: (store: LearnStore) => void,
  goalId: string,
  dataUrl: string,
  name = 'Document area screenshot',
): Promise<SaveScreenshotResult> {
  const bytes = dataUrlBytes(dataUrl)
  if (!bytes) return { ok: false, error: 'Screenshot bytes are not an image (PNG)' }
  if (bytes.length < MIN_PNG_BYTES) {
    return { ok: false, error: 'The capture is blank (the document area may have no visible content)' }
  }
  const saved = await saveGoalImage(getLatest(), goalId, {
    bytes,
    mime: 'image/png',
    name,
    dataUrl,
  })
  if (!saved.ok) return saved
  // `set` is kept in the signature for callers that also maintain an in-memory snapshot; the
  // files manifest is written by saveGoalImage, so no extra store patch is required here.
  void set
  return { ok: true, image: saved.image, url: saved.url }
}

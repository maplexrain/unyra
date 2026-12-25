/**
 * Persistence for document-area screenshots (api.ui.screenshot): store the PNG captured by
 * the main process into the target resource library.
 *
 * Screenshots go through the **resource library**, not images/: they are the same kind of
 * thing as "images the user pasted in" — once they enter context and may be referenced by
 * documents (`![caption](moji:static/uuid)`), they should have a uuid and be visible to
 * res.list. The only difference is the source: these bytes come from capturePage, not a
 * File.
 */
import { writeUserBinary } from '../lib/storage'
import type { MessageImage } from '../agent/types'
import type { LearnStore } from './types'
import { addResource, goalStaticDir, hashBytes, makeResource } from './static'

export type SaveScreenshotResult =
  | { ok: true; image: MessageImage }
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
  const rel0 = goalStaticDir(getLatest(), goalId)
  if (!rel0) return { ok: false, error: 'No directory for this goal; the screenshot cannot be stored' }
  const hash = await hashBytes(bytes)
  const resource = makeResource({ name, ext: 'png', bytes: bytes.length, hash })
  const rel = rel0 + '/' + resource.uuid + '.png'
  /**
   * Must go through the *User* group: rel is a path "relative to the current user"
   * (docs/{goal}/static/…); calling native().storage.* directly resolves it "relative to the
   * data root", so the file lands in {root}/docs/… while the manifest (userRel via
   * buildDocs) lives under users/{uid}/docs/… — manifest has it, file does not, and res.read
   * reports "image unreadable". Same trap as the old case where resources and manifest
   * diverged.
   */
  if (!(await writeUserBinary(rel, dataUrl))) {
    return { ok: false, error: 'Screenshot write failed: the disk write did not succeed (the manifest was not changed)' }
  }
  set(addResource(getLatest(), goalId, resource))
  return {
    ok: true,
    image: {
      id: resource.uuid,
      rel,
      name,
      mime: 'image/png',
      bytes: bytes.length,
    },
  }
}

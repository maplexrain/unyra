/**
 * This file owns avatar image **persistence and retrieval** — compress the picked image to a
 * suitable size, write it into `{user}/assets/`, and return an `asset:` URL; conversely read
 * that URL back into a data URL for `<img>`.
 *
 * The biggest change from before: **the image itself no longer lives in the profile field**.
 * Previously the image was compressed to a data URL written straight into user.yaml (256KB cap;
 * after 4/3 base64 inflation that was over 300k characters), so every launch had to parse this
 * giant string, and the user table, profile sync, and everywhere else that reads user.yaml
 * carried that burden. Now the field holds only an `asset:avatar-file.png` (~thirty characters),
 * and the image is a real file under assets/ (original requirement: 'the user avatar field no
 * longer uses base64, because it is too large; the avatar field may only use a URL').
 *
 * The compression step is still kept: it limits the **file on disk** (an avatar does not need
 * the multi-MB original), and is unrelated to field length.
 */
import { AVATAR_MAX_BYTES } from './types'
import { ASSET_IMAGE_EXT, ASSETS_DIR, assetRelOf, assetUrl } from './assets'
import { readUserImage, writeImage, writeUserImage } from '../lib/storage'
import { t } from '../i18n'

/** Target edge length after compression; an avatar displays at most 64px, so 256 leaves ample headroom for high-density screens */
const MAX_EDGE = 256

/** Prefix of generated file names; used to recognize them when sweeping orphan files (see pruneAvatarAssets in user/store) */
export const AVATAR_FILE_PREFIX = 'avatar-'

/** data URL mime → extension (table in user/assets, shared with background images) */
const MIME_EXT = ASSET_IMAGE_EXT

const DATA_URL_RE = /^data:([\w.+-]+\/[\w.+-]+);base64,([A-Za-z0-9+/=]+)$/

/** base64 to bytes (chunked, so a large image does not blow up String.fromCharCode's argument table) */
export function bytesFromBase64(base64: string): Uint8Array | null {
  try {
    const raw = atob(base64)
    const bytes = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
    return bytes
  } catch {
    return null
  }
}

/** bytes to base64 (chunked, same reason as the decode side) */
function bytesToBase64(bytes: Uint8Array): string {
  let out = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) out += btoa(String.fromCharCode(...bytes.subarray(i, i + chunk)))
  return out
}

/** Recognize the image format from decoded bytes; null when the header matches none of the allowed types */
export function sniffAvatarMime(head: Uint8Array): string | null {
  const b = head instanceof Uint8Array ? head : new Uint8Array(head)
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif'
  if (
    b.length >= 12 &&
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  ) {
    return 'image/webp'
  }
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp'
  return null
}

/** Allowed image mime → file extension; null when the mime is not in the avatar allowlist */
export function avatarExtForMime(mime: string): string | null {
  return MIME_EXT[mime.toLowerCase()] ?? null
}

async function loadImage(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error(t('Image failed to load')))
      img.src = url
    })
    return img
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * Compress an image to a data URL (**for persistence only; it never enters the profile field**).
 *
 * First scale to a longest edge of 256px with canvas, then encode at descending quality until
 * the size fits within AVATAR_MAX_BYTES.
 */
async function compressToDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error(t('Please choose an image file'))
  const img = await loadImage(file)

  const scale = Math.min(1, MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight))
  const w = Math.max(1, Math.round(img.naturalWidth * scale))
  const h = Math.max(1, Math.round(img.naturalHeight * scale))

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error(t('The current browser does not support processing images'))
  // Fill transparent areas of the avatar background with white, to avoid turning black after JPEG conversion
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(img, 0, 0, w, h)

  // Prefer PNG (lossless, supports transparency); fall back to JPEG at descending quality if over the limit
  const png = canvas.toDataURL('image/png')
  if (png.length <= AVATAR_MAX_BYTES * 1.4 && png.startsWith('data:image/')) return png

  for (const q of [0.85, 0.7, 0.55, 0.4, 0.3]) {
    const jpeg = canvas.toDataURL('image/jpeg', q)
    if (jpeg.length <= AVATAR_MAX_BYTES * 1.4) return jpeg
  }
  throw new Error(t('Image is too large; please choose a smaller one'))
}

/**
 * Save a new avatar: compress and write into `assets/`, return its `asset:` URL. Throws Error on
 * failure (the caller prompts the user).
 *
 * The file name carries a timestamp instead of a fixed `avatar.png`: `<img>` caching and the
 * 'avatar looks unchanged right after switching' class of problems follow the name; a name change
 * is one clean invalidation. Old files are cleaned up by pruneAvatarAssets.
 */
export async function saveAvatarFile(file: File): Promise<string> {
  const dataUrl = await compressToDataUrl(file)
  const mime = DATA_URL_RE.exec(dataUrl)?.[1] ?? 'image/png'
  const ext = MIME_EXT[mime] ?? 'png'
  const name = `${AVATAR_FILE_PREFIX}${Date.now()}.${ext}`
  const ok = await writeUserImage(`${ASSETS_DIR}/${name}`, dataUrl)
  if (!ok) throw new Error(t('Avatar save failed'))
  return assetUrl(name)
}

/**
 * Canvas-free persistence for the agent avatar api (api.userInfo.setAvatar): bytes are already
 * validated upstream, so they land on disk as-is — no Image / canvas normalization (those only
 * exist in the DOM; this route must stay usable from the Node side).
 *
 * The file name follows the same timestamp rule as saveAvatarFile: a new name per write, so the
 * old avatar file is an unreferenced orphan swept by pruneAvatarAssets; never delete it here.
 * Returns the `asset:` URL and file name; null when there is no current user or the write failed.
 */
export async function saveAvatarBytes(input: {
  bytes: Uint8Array
  mime: string
  ext: string
}): Promise<{ url: string; name: string } | null> {
  const name = `${AVATAR_FILE_PREFIX}${Date.now()}.${input.ext}`
  const dataUrl = `data:${input.mime};base64,${bytesToBase64(input.bytes)}`
  const ok = await writeUserImage(`${ASSETS_DIR}/${name}`, dataUrl)
  if (!ok) return null
  return { url: assetUrl(name), name }
}

/**
 * Resolve the avatar address in the profile field into a value usable as `<img src>`.
 *
 * - `asset:` → read into a data URL now (returns null if the file cannot be read; the caller
 *   falls back to the text avatar)
 * - `http(s):` → returned as-is, handed to the browser
 * - anything else (e.g. a stray value hand-edited into user.yaml) → null
 */
export async function resolveAvatarSrc(url: string): Promise<string | null> {
  if (!url) return null
  if (url.startsWith('http://') || url.startsWith('https://')) return url
  const rel = avatarRelOf(url)
  if (!rel) return null
  return readUserImage(rel)
}

/**
 * Avatar's `asset:` address → `assets/xxx.png`; null when invalid (or not an avatar).
 *
 * Shape is first judged by user/assets (`asset:` + a plain file name + image extension; path
 * components are blocked at that step), and here the **avatar** rule is tightened: only names
 * starting with `avatar-` are accepted. The avatar field is data and must not be allowed to
 * point at someone else's file under assets/.
 */
function avatarRelOf(url: string): string | null {
  const rel = assetRelOf(url)
  if (!rel) return null
  return rel.slice(ASSETS_DIR.length + 1).startsWith(AVATAR_FILE_PREFIX) ? rel : null
}

/**
 * Land the base64 avatar from legacy data onto a real file under assets/ (one-time migration,
 * see user/store).
 *
 * On migration failure the original value is returned — **keeping that base64 is better than
 * losing the avatar**: bloated as it is, it is the user's avatar. Returns the new `asset:` URL
 * on success.
 */
export async function migrateDataUrlAvatar(uid: string, dataUrl: string): Promise<string> {
  const matched = DATA_URL_RE.exec(dataUrl.trim())
  if (!matched) return dataUrl
  /*
   * Only migrate **bitmaps with a recognized extension** (png / jpeg / webp / gif / bmp, same
   * set as the main process's write allowlist). Unrecognized ones are returned as-is: neither
   * persisted nor field-changed — writing a file whose extension does not match its content is
   * worse than an avatar that does not display, and this is as far as we can go here: that snippet
   * stays in user.yaml and is dropped on read as 'not a URL'. (In practice this never happens: the
   * upload path only produces canvas png / jpeg.)
   */
  const ext = MIME_EXT[matched[1]]
  if (!ext) return dataUrl
  const name = `${AVATAR_FILE_PREFIX}${Date.now()}.${ext}`
  /*
   * Here writeImage relative to the **data root** must be used, not writeUserImage: migration
   * happens before setUserScope (in bootstrapUsers), when 'who the current user is' is not yet
   * known; writeUserImage would compute null and fail silently — and the avatar would be gone.
   */
  const ok = await writeImage(`users/${uid}/${ASSETS_DIR}/${name}`, dataUrl)
  return ok ? assetUrl(name) : dataUrl
}

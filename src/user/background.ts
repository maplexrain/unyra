/**
 * This file owns global background-image **persistence, retrieval, and legacy-data migration**
 * — a pair with user/avatar, differing only in the image's purpose (avatar vs full-screen
 * wallpaper), so the rules are identical:
 *
 * - the picked image is written into `{user}/assets/`; the config keeps only an `asset:` address;
 * - image bytes never appear in the config (original requirement: 'the global background image
 *   should also move into the assets directory; the original field may hold only a URL reference').
 *
 * The two paths differ only in **size preference**: an avatar displays at 64px, so compressing
 * to 256 suffices; a wallpaper must fill a screen, and shrinking it makes it blurry on the spot.
 * So the strategy here is: images already small are **persisted as-is** (no re-encoding, one
 * less generation of loss); only oversized ones are scaled to 2560px before encoding.
 */
import { ASSET_IMAGE_EXT, ASSETS_DIR, assetRelOf, assetUrl } from './assets'
import { getAppearance, setAppearance } from '../lib/appearance'
import { presetSrcOf, type CustomBackgroundConfig } from '../lib/customBackground'
import { listUserDir, readUserImage, removeUserPath, writeUserImage } from '../lib/storage'
import { t } from '../i18n'

/** Prefix of generated file names; used to recognize them when sweeping orphan files (see reconcileBackgroundAssets) */
export const BG_FILE_PREFIX = 'bg-'

/**
 * Size cap for 'persist as-is'.
 *
 * Images smaller than this write their original bytes directly: each re-encoding loses a
 * generation of quality, and a wallpaper fills the screen, so blur on zoom is visible. Only
 * larger ones (phone originals, DSLR shots often tens of MB) go through scaling.
 */
const DIRECT_MAX_BYTES = 4 * 1024 * 1024

/** Longest edge after scaling: enough to cover a 4K screen; larger only wastes disk */
const MAX_EDGE = 2560

/** Descending JPEG quality ladder after scaling, until within DIRECT_MAX_BYTES */
const QUALITY_LADDER = [0.9, 0.8, 0.7, 0.55]

const DATA_URL_RE = /^data:([\w.+-]+\/[\w.+-]+);base64,([A-Za-z0-9+/=]+)$/

/**
 * Which image number within the same millisecond.
 *
 * File names distinguish old/new by timestamp (a switch means a new address, and `<img>`
 * caching plus the 'still looks old right after switching' class of problems follow the name),
 * but the migration step writes **several images back to back in one loop** — relying on
 * Date.now() alone makes them collide on the same name, the later overwriting the earlier.
 */
let seq = 0

/** File → data URL (passed through in memory only; not persisted as base64) */
function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new Error(t('Image failed to load')))
    }
    reader.onerror = () => reject(new Error(t('Image failed to load')))
    reader.readAsDataURL(file)
  })
}

async function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  const img = new Image()
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve()
    img.onerror = () => reject(new Error(t('Image failed to load')))
    img.src = dataUrl
  })
  return img
}

/** Scale within MAX_EDGE then encode as JPEG, descending quality until the size meets the target */
async function shrinkToFit(dataUrl: string): Promise<string> {
  const img = await loadImage(dataUrl)
  const scale = Math.min(1, MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight))
  const w = Math.max(1, Math.round(img.naturalWidth * scale))
  const h = Math.max(1, Math.round(img.naturalHeight * scale))

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error(t('The current browser does not support processing images'))
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(img, 0, 0, w, h)

  for (const q of QUALITY_LADDER) {
    const jpeg = canvas.toDataURL('image/jpeg', q)
    if (jpeg.length <= DIRECT_MAX_BYTES * 1.4) return jpeg
  }
  throw new Error(t('Image is too large; please choose a smaller one'))
}

/** Land a chunk of image bytes under assets/, return its `asset:` address; null if it cannot be written */
async function storeImage(dataUrl: string): Promise<string | null> {
  const rawMime = DATA_URL_RE.exec(dataUrl)?.[1] ?? ''
  // Already small and a recognized type: persist original bytes directly, skip canvas
  const direct = dataUrl.length <= DIRECT_MAX_BYTES * 1.4 && ASSET_IMAGE_EXT[rawMime]

  let data = dataUrl
  let mime = rawMime
  if (!direct) {
    data = await shrinkToFit(dataUrl)
    mime = DATA_URL_RE.exec(data)?.[1] ?? 'image/jpeg'
  }
  const ext = ASSET_IMAGE_EXT[mime] ?? 'jpg'
  const name = `${BG_FILE_PREFIX}${Date.now()}-${seq++}.${ext}`
  const ok = await writeUserImage(`${ASSETS_DIR}/${name}`, data)
  return ok ? assetUrl(name) : null
}

/**
 * Land the user-picked image under assets/, return its `asset:` address. Throws Error on
 * failure (the caller prompts the user).
 */
export async function saveBackgroundImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error(t('Please choose an image file'))
  const url = await storeImage(await readAsDataUrl(file))
  if (!url) throw new Error(t('Background image save failed'))
  return url
}

/**
 * Resolve the address in the config into a value CSS / `<img>` can use directly.
 *
 * - `preset:xxx` → built-in wallpaper data URL (the constant lives in code, available sync)
 * - `asset:xxx`  → read into a data URL now (file missing / unreadable → null; the caller
 *   treats it as 'this one is gone')
 * - `http(s):`   → handed to the browser as-is
 * - `data:`      → passed through as-is: **a door kept only for legacy data**; once
 *   reconcileBackgroundAssets migrates them into assets/ this path is never hit again
 *   (the UI itself only produces the first three)
 */
export async function resolveBackgroundSrc(url: string): Promise<string | null> {
  if (!url) return null
  const preset = presetSrcOf(url)
  if (preset) return preset
  if (url.startsWith('http://') || url.startsWith('https://')) return url
  // The legacy base64 not yet migrated: let it display first; it will be gone after the next launch
  if (url.startsWith('data:')) return url
  const rel = assetRelOf(url)
  if (!rel) return null
  return readUserImage(rel)
}

/** Whether an address points at a **background image** under assets/ (migration and sweep recognize only this class) */
function backgroundRelOf(url: string): string | null {
  const rel = assetRelOf(url)
  if (!rel) return null
  return rel.slice(ASSETS_DIR.length + 1).startsWith(BG_FILE_PREFIX) ? rel : null
}

/** Addresses of all images in the config (deduped) */
function collectRefs(cfg: CustomBackgroundConfig): string[] {
  const out = new Set<string>()
  if (cfg.singleImageUrl) out.add(cfg.singleImageUrl)
  for (const g of cfg.groups) for (const img of g.images) if (img.url) out.add(img.url)
  return [...out]
}

/**
 * Reconcile once at startup: **migrate the legacy base64 into assets/, then remove orphaned old
 * files no one references**.
 *
 * The two are done together because both need the same answer — 'which images are referenced
 * in the config now' — and this moment is unique in startup (settings just read in, user scope
 * already set, see enterUserScope in lib/boot): only then is the config complete and writes to
 * the current user directory possible.
 *
 * Migration is **per image**, and the config is written back only when an address actually
 * changed: a failed write keeps that image as-is (retried next launch); the whole config must
 * never be lost over one image failing to write.
 */
export async function reconcileBackgroundAssets(): Promise<void> {
  const cfg = getAppearance().customBg
  if (!cfg) return

  /** The form of an address after migration (original value returned if unchanged) */
  const migrate = async (url: string): Promise<string> => {
    if (!url.startsWith('data:')) return url
    try {
      return (await storeImage(url)) ?? url
    } catch {
      // Cannot shrink / cannot write: keep that base64, at least the image survives
      return url
    }
  }

  let changed = false
  const migrated = new Map<string, string>()
  for (const url of collectRefs(cfg)) {
    const next = await migrate(url)
    migrated.set(url, next)
    if (next !== url) changed = true
  }

  const resolved: CustomBackgroundConfig = {
    ...cfg,
    singleImageUrl: migrated.get(cfg.singleImageUrl) ?? cfg.singleImageUrl,
    groups: cfg.groups.map((g) => ({
      ...g,
      images: g.images.map((img) => ({ ...img, url: migrated.get(img.url) ?? img.url })),
    })),
  }
  if (changed) setAppearance({ ...getAppearance(), customBg: resolved })

  /*
   * Sweep: which assets/ background images the config actually references now. The criterion uses
   * the **post-migration** config — using the pre-migration one would delete freshly landed
   * files on the spot for 'not yet referenced'.
   */
  const keep = new Set(
    collectRefs(resolved)
      .map((u) => backgroundRelOf(u))
      .filter((rel): rel is string => rel !== null),
  )
  for (const entry of await listUserDir(ASSETS_DIR)) {
    if (entry.dir || !entry.name.startsWith(BG_FILE_PREFIX)) continue
    const rel = `${ASSETS_DIR}/${entry.name}`
    if (keep.has(rel)) continue
    await removeUserPath(rel)
  }
}

/**
 * This file owns the **address convention** for the `assets/` directory (static resources)
 * under the user directory: what the URL looks like and how it maps to a relative path on disk.
 * Pure functions; no React, no IO, so it is easy to unit test.
 *
 * Why this layer exists: profile fields may hold only a **URL** (one tiny string), while static
 * resources themselves are real files on disk. A convention in between must convert both ways
 * and make it impossible to smuggle anything else in through 'other means'. The convention here
 * is:
 *
 *   `asset:avatar-1730000000000.png`  ⇄  `assets/avatar-1730000000000.png`
 *
 * i.e. '`asset:` + a **plain file name**'. Why only a plain file name (no directory, no `..`):
 * this string ultimately comes from user.yaml, which can be hand-edited and may one day be
 * imported from elsewhere. Narrowing its shape to 'a file name' leaves no room for path
 * traversal here — the main process side still has resolveInside as a backstop, but two gates
 * are steadier than one (see electron/storage/files).
 *
 * The directory is named `assets` per the requirement (original: 'add an assets directory under
 * the user directory to hold static resources such as avatars'); other static resources will
 * go here too, so this conversion layer is not named avatar-specific and only knows 'which file
 * under assets'.
 */

/** Directory name for static resources under the user directory */
export const ASSETS_DIR = 'assets'

/** URL scheme prefix for built-in static resources */
export const ASSET_SCHEME = 'asset:'

/**
 * File names allowed under assets/: a readable name + an image extension.
 *
 * Same extension set as IMAGE_MIME in electron/storage/binary (that side decides 'can it be
 * written', this side decides 'is this URL recognized'). Both sides agree, so a URL can both be
 * written and displayed.
 */
const ASSET_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpe?g|webp|gif|bmp)$/i

/** Whether a file name can serve as a resource address (no path components allowed) */
export function isAssetFile(name: string): boolean {
  // One more gate: `..` and separators are rejected even if they slip past the regex (the regex already forbids `/` `\`; this is double insurance)
  if (name.includes('..') || name.includes('/') || name.includes('\\')) return false
  return ASSET_FILE_RE.test(name)
}

/** `assets/xxx.png` → `asset:xxx.png` */
export function assetUrl(rel: string): string {
  const name = rel.startsWith(ASSETS_DIR + '/') ? rel.slice(ASSETS_DIR.length + 1) : rel
  return ASSET_SCHEME + name
}

/** Whether this string is a built-in resource address */
export function isAssetUrl(v: string): boolean {
  return v.startsWith(ASSET_SCHEME) && isAssetFile(v.slice(ASSET_SCHEME.length))
}

/** `asset:xxx.png` → `xxx.png`; null when it is not a built-in resource address (or the name is invalid) */
export function assetFileOf(url: string): string | null {
  if (!isAssetUrl(url)) return null
  return url.slice(ASSET_SCHEME.length)
}

/** `asset:xxx.png` → `assets/xxx.png` (relative to the **current user directory**, for the *User* group in lib/storage) */
export function assetRelOf(url: string): string | null {
  const name = assetFileOf(url)
  return name ? `${ASSETS_DIR}/${name}` : null
}

/* ---------- Recognized image types ---------- */

/**
 * Image types allowed under assets/ (mime ↔ extension).
 *
 * Same **set** as IMAGE_MIME in electron/storage/binary: that side decides 'can it be written',
 * this side decides 'is it recognized'. Write and read must agree for an address to both land
 * on disk and display. Avatars and background images share this table — they are both images
 * under assets/, so there is no reason to recognize a different set each.
 */
export const ASSET_IMAGE_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
}

/** Reverse table: extension (lowercase, with dot) → mime */
export const ASSET_IMAGE_MIME: Record<string, string> = Object.fromEntries(
  Object.entries(ASSET_IMAGE_EXT).map(([mime, ext]) => ['.' + ext, mime]),
)

/**
 * The two "live images" of a web card: page screenshot and site logo.
 *
 * Both go the same route — fetched from the main process (`native().web.capture` /
 * `web.fetchBinary`), shrunk here, and finally written into node data as a data URL.
 * Shrinking is required: these two images persist with state.json and travel with the
 * share package; an original-size PNG alone is hundreds of KB, and a few dozen cards
 * would bloat the archive.
 *
 * Image-quality line (product's own words: "quality does not need to be high"):
 * screenshot long edge 420, JPEG 0.55; logo scaled to 32 square.
 *
 * Pure browser capability (Image + canvas), so it lives in the renderer layer; when no
 * canvas is available (test env) it returns undefined, and the caller treats it as
 * "not captured this turn" without affecting other fields.
 */

/** Screenshot long edge (card face 208; 2× pixel density is enough) */
const SHOT_MAX_W = 420
/** Screenshot JPEG quality: low quality, enough to tell which page it is */
const SHOT_QUALITY = 0.55
/** Logo side-length cap */
const ICON_MAX = 32

function canDraw(): boolean {
  return typeof document !== 'undefined' && typeof Image !== 'undefined'
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('The image could not be decoded'))
    img.src = src
  })
}

/** Scale proportionally within maxW, output JPEG data URL; return as-is if already small enough (avoid a second lossy pass) */
export async function shrinkToJpeg(dataUrl: string, maxW = SHOT_MAX_W, quality = SHOT_QUALITY): Promise<string | undefined> {
  if (!canDraw() || !dataUrl) return undefined
  try {
    const img = await loadImage(dataUrl)
    const w = img.naturalWidth || img.width
    const h = img.naturalHeight || img.height
    if (!w || !h) return undefined
    if (w <= maxW && dataUrl.startsWith('data:image/jpeg')) return dataUrl
    const scale = Math.min(1, maxW / w)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(w * scale))
    canvas.height = Math.max(1, Math.round(h * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', quality)
  } catch {
    return undefined
  }
}

/** Scale proportionally within a maxPx box, output PNG data URL (logos are often transparent; do not convert to JPEG) */
export async function shrinkIcon(dataUrl: string, maxPx = ICON_MAX): Promise<string | undefined> {
  if (!canDraw() || !dataUrl) return undefined
  try {
    const img = await loadImage(dataUrl)
    const w = img.naturalWidth || img.width
    const h = img.naturalHeight || img.height
    if (!w || !h) return undefined
    if (w <= maxPx && h <= maxPx && dataUrl.length < 12_000) return dataUrl
    const scale = Math.min(1, maxPx / Math.max(w, h))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(w * scale))
    canvas.height = Math.max(1, Math.round(h * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png')
  } catch {
    return undefined
  }
}

/** Page screenshot: shrunk data URL + original aspect ratio (the card face expands fully by this ratio) */
export interface PageShot {
  dataUrl: string
  aspect: number
}

/** Capture the whole viewport (background tabs can be captured too, see electron/app/webSession/sessionCapture), then shrink */
export async function grabPageShot(capture: () => Promise<{ ok: true; dataUrl: string; width: number; height: number } | { ok: false; error: string }>): Promise<PageShot | undefined> {
  try {
    const r = await capture()
    if (!r.ok) return undefined
    const dataUrl = await shrinkToJpeg(r.dataUrl)
    if (!dataUrl) return undefined
    const aspect = r.width > 0 && r.height > 0 ? r.height / r.width : 0
    return { dataUrl, aspect: aspect > 0 ? aspect : 0.62 }
  } catch {
    return undefined
  }
}

/** Fetch the bytes of a favicon address and scale into a small image; undefined if the site gives none / it cannot be fetched */
export async function grabIcon(
  url: string,
  fetchBinary: (url: string) => Promise<{ ok: true; dataUrl: string } | { ok: false; error: string }>,
): Promise<string | undefined> {
  if (!url) return undefined
  try {
    const r = await fetchBinary(url)
    if (!r.ok) return undefined
    return await shrinkIcon(r.dataUrl)
  } catch {
    return undefined
  }
}

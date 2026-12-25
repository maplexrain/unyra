/**
 * Parsing and hydration of 'inline images' in docs: image files in the same directory (or a
 * subdirectory) as the doc, referenced by relative path (`![figure](hero.png)`,
 * `![](shots/a.png)`), read as bytes and attached as a data URL at render time.
 *
 * Why data URL instead of allowing file://: production pages load via file://, and the CSP
 * img-src 'self' matches nothing for file: sources — a relative path either resolves to dist/
 * (the app's install directory, not the doc's) or is blocked by CSP; 'document resources
 * fail to load' comes from exactly this (2026-10-01). Bytes are read through the existing
 * storage bridge (storage.readImage), the same path as resource-library images
 * (moji:static → data URL), so CSP needs no change at all.
 *
 * Same approach as lib/staticView: marked emits <img src>, hydration runs after DOM commit;
 * progress is recorded on the element by source src, and reruns are idempotent no-ops. This
 * module does not know the store — where the doc and root are is injected by the caller
 * through a closure (see the two resolver factories).
 */
import { loadImageByRel } from '../learn/static'
import { readImage, storageInfo } from './storage'
import { readLocalImage } from './localFiles'
import { t } from '../i18n'

export type LocalImageResolver = (src: string) => Promise<string | null>

/* ---------- Pure predicates (cases in tests/docImages.test.ts) ---------- */

/** Is this <img>'s src a 'relative path next to the doc': no protocol, not leading /, not an anchor */
export function isRelativeImageSrc(src: string): boolean {
  const s = src.trim()
  if (!s || s.startsWith('#')) return false
  // Anything with a protocol (data: blob: http: https: moji: file: …) is not an 'inline file'
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s)) return false
  if (s.startsWith('//') || s.startsWith('/')) return false
  return true
}

/**
 * Image references that need 'read bytes and write back to src' = relative paths + file:/// .
 * At parse time (lib/markdown's image renderer), these references get **no src** on this
 * basis — the browser should not request it itself (in production that is the direct source
 * of ERR_FILE_NOT_FOUND); only data-moji-local-src is marked, waiting for hydration to read
 * bytes by the doc directory.
 */
export function isLocalPendingImageSrc(src: string): boolean {
  return isRelativeImageSrc(src) || /^file:\/\//i.test(src.trim())
}

/** file:/// URL → local path (forward slashes, drive letter first); null if not a local file path */
export function fileUrlToPath(src: string): string | null {
  if (!/^file:\/\//i.test(src)) return null
  try {
    let p = decodeURIComponent(new URL(src).pathname)
    // The pathname of file:///C:/x is /C:/x: drop the extra slash
    if (/^\/[A-Za-z]:\//.test(p)) p = p.slice(1)
    if (!/^[A-Za-z]:\//.test(p)) return null // Only drive-letter paths; UNC and POSIX roots are not recognized
    return p.replace(/\/+$/, '')
  } catch {
    return null
  }
}

/**
 * Resolve a relative path against a directory (posix style, same shape as the storage layer's
 * user-area rel). **The first segment of the base is the allowed ceiling**: `..` can climb
 * only up to the base's level, null above that — the caller passes as wide a base as they
 * allow (node docs pass the docs/… directory, naturally sealed inside the data tree;
 * further out-of-bounds checks are each resolver's own clamp).
 */
export function joinUnderDir(dir: string, src: string): string | null {
  const base = dir.replace(/\\/g, '/').replace(/\/+$/, '').split('/').filter(Boolean)
  for (const seg of src.trim().replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      // Stop climbing when only the base's first segment remains: that is this channel's boundary
      if (base.length <= 1) return null
      base.pop()
      continue
    }
    base.push(seg)
  }
  return base.length ? base.join('/') : null
}

/** Is the local path inside the directory (including subdirectories); both separators accepted, case-insensitive compare (Windows) */
export function pathInside(dir: string, p: string): boolean {
  const d = dir.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  const n = p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  return n.startsWith(d + '/') && n.length > d.length + 1
}

/* ---------- Resolvers for the two document kinds ---------- */

export interface NodeDocImageDeps {
  /** The directory this doc lives in (user-area relative, e.g. docs/notes/limit.notes); taken now — each resident body slice is its own doc */
  dirRel: () => string | null
}

/**
 * Inline resolution for node docs (teaching docs / notes). Relative paths resolve against the
 * doc directory and **must land inside the docs/ data tree** — this channel's boundary is
 * the learning data, not the whole disk; file:/// absolute paths only accept those under the
 * app data root (the root is read once from storageInfo and cached).
 */
export function createNodeDocImageResolver(deps: NodeDocImageDeps): LocalImageResolver {
  let root: string | null = null
  const rootOf = async (): Promise<string | null> => {
    if (root === null) {
      const info = await storageInfo().catch(() => null)
      root = info?.root ? info.root.replace(/[\\/]+$/, '') : ''
    }
    return root || null
  }
  return async (src) => {
    if (isRelativeImageSrc(src)) {
      const dir = deps.dirRel()
      if (!dir) return null
      const rel = joinUnderDir(dir, src)
      if (!rel || !rel.startsWith('docs/')) return null
      // Share one image cache with chat bubbles (learn/images, key = rel): the same image is read from disk once
      const loaded = await loadImageByRel(rel).catch(() => null)
      return loaded?.url ?? null
    }
    const abs = fileUrlToPath(src)
    if (!abs) return null
    const rootDir = await rootOf()
    if (!rootDir || !pathInside(rootDir, abs)) return null
    return readImage(abs)
  }
}

/**
 * Inline resolution for external local md (LocalDoc): relative paths resolve against its
 * **own directory**, and file:/// only accepts paths inside it — external doc resources are
 * the files next to it, nothing more. Reads go through local:readAttach (attachment channel
 * for any absolute path; image extensions return a data URL) — the storage group only
 * accepts paths inside the data directory, and external files would be rejected as 'invalid
 * path' there.
 */
export function createLocalDocImageResolver(filePath: string): LocalImageResolver {
  const dir = filePath.replace(/\\/g, '/').replace(/\/+$/, '').split('/').slice(0, -1).join('/')
  return async (src) => {
    if (isRelativeImageSrc(src)) {
      const rel = joinUnderDir(dir, src)
      if (!rel) return null
      /*
       * We can no longer require pathInside(dir, rel): imported course repos commonly have
       * markdown/week9.md reference ../images/xxx.png, and the image sits in the markdown
       * directory's **sibling directory**. The old logic judged any climb out of the doc
       * directory as out of bounds, so every page image rendered as 'load failed'. joinUnderDir
       * still keeps `..` within drive/root, and readLocalImage only allows image extensions.
       */
      return readLocalImage(rel)
    }
    const abs = fileUrlToPath(src)?.replace(/\\/g, '/')
    if (!abs || !pathInside(dir, abs)) return null
    return readLocalImage(abs)
  }
}

/* ---------- Hydration ---------- */

/** Hydration progress recorded on the element: done / missing do not change again; pending (body rebuilt first) re-runs from data-moji-local-src */
const STATE_ATTR = 'data-moji-local-state'
const ORIG_ATTR = 'data-moji-local-src'
/** Placeholder text when unreadable (file missing / out of bounds rejected): a quiet gray word, no border, no background */
export const LOCAL_IMG_MISSING = 'moji-local-img-missing'

/**
 * Read inline-referenced image bytes and write them back to src.
 *
 * Two sources: `img[data-moji-local-src]` marked at marked parse time (Markdown relative
 * references, **never had a src**, so the browser sends no request), and hand-written
 * `<img src="relative/file:">` in the body (the src is stripped here on the spot; one beat
 * late beats leaving it to 404). Three-state idempotency: if the body is rebuilt during
 * hydration (agent rewrite, switching tabs back), rerunning hydration handles the pending
 * ones again.
 */
export function hydrateDocImages(root: HTMLElement, resolve: LocalImageResolver): () => void {
  let disposed = false
  /** Parse one src concurrently only once (five references to the same image in one doc = one disk read) */
  const inflight = new Map<string, Promise<string | null>>()
  const once = (src: string): Promise<string | null> => {
    let p = inflight.get(src)
    if (!p) {
      p = resolve(src).catch(() => null)
      inflight.set(src, p)
    }
    return p
  }
  for (const img of Array.from(root.querySelectorAll<HTMLImageElement>('img'))) {
    const state = img.getAttribute(STATE_ATTR)
    if (state === 'done' || state === 'missing') continue
    const orig = (state === 'pending' ? img.getAttribute(ORIG_ATTR) : (img.getAttribute(ORIG_ATTR) ?? img.getAttribute('src')))?.trim()
    if (!orig || !isLocalPendingImageSrc(orig)) continue
    img.setAttribute(STATE_ATTR, 'pending')
    img.setAttribute(ORIG_ATTR, orig)
    /*
     * The preview pane is display:none in reading mode but stays mounted. When an image is
     * attached here as a data URL, if it still carries marked's loading="lazy", Chromium leaves
     * off-screen images hanging; switching to edit mode may not trigger a reload either — the
     * user sees a blank slice in the split preview. Inline images are already in-memory data
     * URLs; there is no bandwidth to save, so eager directly.
     */
    img.loading = 'eager'
    if (img.hasAttribute('src')) img.removeAttribute('src')
    void once(orig).then((url) => {
      // In slice hydration, root is an off-screen temp container whose nodes move into the body later: as long as the img is alive
      // (already attached to the body, or still in the temp container) continue attaching images; after the slice is destroyed, isConnected is false.
      if (disposed || !(img.isConnected || root.contains(img))) return
      if (url) {
        img.setAttribute(STATE_ATTR, 'done')
        img.src = url
      } else {
        img.setAttribute(STATE_ATTR, 'missing')
        // No border or background: when unreadable, fall back to a quiet gray word (the alt is the author's caption, prefer it)
        const note = img.ownerDocument!.createElement('span')
        note.className = LOCAL_IMG_MISSING
        note.textContent = (img.getAttribute('alt') ?? '').trim() || t('Image failed to load')
        img.replaceWith(note)
      }
    })
  }
  return () => {
    disposed = true
  }
}

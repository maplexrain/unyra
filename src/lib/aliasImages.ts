/**
 * Hydration for `![caption](@files/<name>)` images in documents.
 *
 * Markdown is a pure, source-cached function and cannot read the goal store, so it emits
 * `<img data-moji-alias-src="@files/…">` with no `src`. The workspace registers a reader here;
 * after DOM commit the bytes are read through storage and written back as a data URL. The
 * picture settles into the same centered figure + small caption used by the legacy static
 * renderer, so the two paths look identical while `@files` is the only form new documents use.
 */
import { t } from '../i18n'

export interface AliasImageView {
  /** Resolve one `@files/…` alias to a displayable image; null when missing/unreadable */
  load: (alias: string) => Promise<{ url: string; name: string } | null>
}

let current: AliasImageView | null = null
/** Hydrators that ran before the workspace registered its reader (child effects run first). */
const pending = new Set<() => void>()

/** Registered by the workspace; pass null to unregister. Pending hydrators run immediately. */
export function setAliasImageView(view: AliasImageView | null): void {
  current = view
  if (!view) return
  for (const run of [...pending]) {
    pending.delete(run)
    run()
  }
}

function nameOf(alias: string): string {
  const clean = alias.split(/[?#]/)[0] ?? alias
  const seg = clean.split('/').filter(Boolean).pop() ?? clean
  try {
    return decodeURIComponent(seg)
  } catch {
    return seg
  }
}

function captionOf(img: HTMLImageElement, fallback: string): string {
  const alt = (img.getAttribute('alt') ?? '').replace(/\s+/g, ' ').trim()
  return (alt || fallback).slice(0, 120)
}

function setCaption(doc: Document, frame: HTMLElement, caption: string): void {
  if (!caption) return
  let el = frame.querySelector<HTMLElement>('.moji-static-caption')
  if (!el) {
    el = doc.createElement('span')
    el.className = 'moji-static-caption'
    frame.appendChild(el)
  }
  el.textContent = caption
}

/**
 * Hydrate all alias images under root. Returns an undo that marks the run disposed; pending
 * reads stop writing into detached DOM.
 */
export function hydrateAliasImages(root: HTMLElement): () => void {
  const doc = root.ownerDocument
  let disposed = false
  const images = Array.from(root.querySelectorAll<HTMLImageElement>('img[data-moji-alias-src]'))
  if (!images.length) return () => {}

  for (const img of images) {
    const alias = (img.getAttribute('data-moji-alias-src') ?? '').trim()
    if (!alias || img.dataset.mojiAliasState) continue

    const start = (): void => {
      if (disposed || !img.isConnected || img.dataset.mojiAliasState) return
      img.dataset.mojiAliasState = 'loading'

      const frame = doc.createElement('span')
      frame.className = 'moji-static-imgwrap moji-static-loading'
      img.replaceWith(frame)
      frame.appendChild(img)
      img.classList.add('moji-static-img')
      img.removeAttribute('src')
      const hint = doc.createElement('span')
      hint.className = 'moji-static-hint'
      hint.textContent = t('Reading...')
      frame.appendChild(hint)

      void (async () => {
        const loaded = await current?.load(alias).catch(() => null)
        if (disposed || !frame.isConnected) return
        if (!loaded) {
          frame.classList.remove('moji-static-loading')
          frame.classList.add('moji-static-card', 'moji-static-file', 'moji-static-card-missing')
          hint.textContent = t('File missing')
          return
        }
        img.src = loaded.url
        frame.classList.remove('moji-static-loading')
        frame.classList.add('moji-static-figure')
        hint.remove()
        setCaption(doc, frame, captionOf(img, loaded.name || nameOf(alias)))
        img.dataset.mojiAliasState = 'ready'
      })()
    }

    if (!current) {
      const run = (): void => {
        pending.delete(run)
        start()
      }
      pending.add(run)
      continue
    }
    start()
  }

  return () => {
    disposed = true
  }
}
/**
 * How resource references in a doc (`![caption](moji:static/<uuid>)` /
 * `[text](moji:static/<uuid>)`) appear in the UI.
 *
 * Why not in renderNote: that is a pure function whose output is cached by source (see
 * lib/markdown). What type this uuid is, how large, where the bytes are — that is a
 * list/disk matter; stuffing the store into the pure function makes the cache dirty at
 * once. So it follows the same approach as function plots (lib/plot) and 'got it' annotations
 * (lib/annotation): marked emits `<img src="moji:static/…">` /
 * `<a href="moji:static/…">`, and after DOM commit it is turned into the real thing (see
 * effect ① in MarkdownView).
 *
 * This module knows neither the store nor the learning data: list lookup, byte read, and
 * file manager location are all registered by the workspace (see setStaticView). It can be
 * reasoned about in isolation and does not depend on React.
 *
 * Three shapes, decided jointly by 'element kind + resource type + readable':
 * - `![](...)` + image resource → inline image (cache checked synchronously first;
 *   placeholder then async read if absent)
 * - `![](...)` + non-image / unknown uuid / missing file → file card (the original <img>
 *   is swapped out)
 * - `[](...)` → always a file card: add styling and append suffix + size after the link
 *   text; **do not swallow the link's own text** (that is the author's note)
 */

import { t } from '../i18n'
import {
  fileNameOf,
  formatBytes,
  isImageExt,
  uuidFromHref,
  type StaticResource,
} from '../learn/static'

/**
 * Capabilities injected by the workspace. When unregistered (e.g. a doc rendered outside
 * the workspace), references stay as placeholders; this layer does no lookup or guessing.
 */
export interface StaticView {
  /** The resource entry in the list; null if absent */
  resource: (uuid: string) => StaticResource | null
  /** Read the cached data URL synchronously (null if not read yet) */
  cachedUrl: (uuid: string) => string | null
  /** Read bytes asynchronously (only images need it) */
  loadUrl: (uuid: string) => Promise<string | null>
  /** Locate this file in the system file manager */
  reveal: (uuid: string) => void
  /** Subscribe to 'an image came back' and repaint on it */
  subscribe: (cb: () => void) => () => void
}

let current: StaticView | null = null

/**
 * Notification when the registry changes: every hydrated document reruns on it.
 *
 * Why it is needed: a child component's layout effect runs before the parent's; when
 * MarkdownView first mounts, the workspace has not registered the resolver yet (registration
 * happens in the parent's effect). Looking up only at mount would leave references stuck at
 * 'resource missing' forever; rerunning the whole thing on registry change removes this
 * timing problem.
 */
const listeners = new Set<() => void>()

/** Registered once by the workspace (closure holds store and goalId); pass null to unregister */
export function setStaticView(view: StaticView | null): void {
  if (current === view) return
  current = view
  for (const cb of [...listeners]) cb()
}

/* ---------- Class names (see the .moji-static-* group in index.css) ---------- */

/** Card (used by both <a> and the kind swapped from <img>) */
const CARD = 'moji-static-card'
/** Resource missing / file absent: dashed border, warning color */
const CARD_MISSING = 'moji-static-card-missing'
/** Card swapped from <img> (separated from the <a> card for individual tuning) */
const CARD_FILE = 'moji-static-file'
/** The inline image itself */
const IMG = 'moji-static-img'
/** Outer shell during placeholder phase (the image sits inside); after loading it becomes the figure shell */
const IMG_WRAP = 'moji-static-imgwrap'
/** Settled image: block-level, centered, name in small type underneath */
const IMG_FIGURE = 'moji-static-figure'
/** Small caption under a settled image */
const IMG_CAPTION = 'moji-static-caption'
/** Bytes still being read; removed when done */
const IMG_LOADING = 'moji-static-loading'
/** Placeholder text 'reading…' */
const HINT = 'moji-static-hint'
/** Suffix badge */
const ICON = 'moji-static-icon'
/** Display name */
const NAME = 'moji-static-name'
/** Size */
const SIZE = 'moji-static-size'
/** State note such as 'resource missing / file absent' */
const NOTE = 'moji-static-note'
/** Metadata appended after the <a> card (replaced whole on repaint) */
const META = 'moji-static-meta'

/**
 * Click-locate marker attributes.
 *
 * Uses **delegation**, not per-element listeners: cards are patched in (placeholder shell
 * and card swap elements); per-element listeners would have to be moved every swap, and a
 * missed one means 'click does nothing'. Attach once on the body root, judge by closest,
 * and ignore however many elements swap.
 * Value is the uuid (malformed reference gives an empty string: still preventDefault, but
 * do not locate a nonexistent file).
 */
const REF_ATTR = 'data-static-ref'

interface Rec {
  /** Original element (img or a); the <img> error listener attaches here and must be removed on undo */
  origin: HTMLElement
  /** Element currently representing this resource: points to the new element after swapping to a card or wrapping in a placeholder shell */
  node: HTMLElement
  kind: 'img' | 'a'
  /** The uuid in the list; on malformed reference it degrades to 'the characters that look like an id', display only */
  uuid: string
  /** Reference itself malformed: treat directly as 'resource missing', do not locate a file */
  broken: boolean
  /** The version already written to the DOM (signature), used to skip needless rewrites */
  applied: string
  /** The data URL actually set on <img>: error uses it to judge whether the failure is 'our image' */
  appliedUrl: string
  /** Read once, file absent: settle as a card, no retry (otherwise the disk would be read on every notification) */
  failed: boolean
  /** Bytes being read, so the same image is not read concurrently multiple times */
  loading: boolean
  /** Whether the placeholder shell has already been wrapped */
  wrapped: boolean
  /** Metadata appended after <a>; old one removed before repaint */
  meta: HTMLElement | null
  /** <img> error listener (attached once) */
  onError: (() => void) | null
}

/** Handle all moji:static references under root: patch image src, file cards, click-locate. Returns the undo function */
export function hydrateStaticFiles(root: HTMLElement): () => void {
  const doc = root.ownerDocument
  const recs: Rec[] = []
  let disposed = false

  /** The <img> currently representing this resource; gone after swapping to a card */
  const imageOf = (rec: Rec): HTMLImageElement | null =>
    rec.node.tagName === 'IMG' ? (rec.node as HTMLImageElement) : rec.node.querySelector('img')

  /** Move the 'click-locate' marker onto the current element (needed during the collect phase, so it goes first) */
  const markRef = (rec: Rec, node: HTMLElement): void => {
    rec.node.removeAttribute(REF_ATTR)
    node.setAttribute(REF_ATTR, rec.broken ? '' : rec.uuid)
    rec.node = node
  }

  /* ---------- Collect: the body was just written once; the references now are all of them ---------- */

  const selector =
    'img[src^="unyra:static/"], img[src^="moji:static/"], a[href^="unyra:static/"], a[href^="moji:static/"]'
  for (const el of Array.from(root.querySelectorAll<HTMLElement>(selector))) {
    const kind: 'img' | 'a' = el.tagName === 'IMG' ? 'img' : 'a'
    const raw = (kind === 'img' ? el.getAttribute('src') : el.getAttribute('href')) ?? ''
    const uuid = uuidFromHref(raw)
    const schemeLen = raw.toLowerCase().startsWith('unyra:static/') ? 'unyra:static/'.length : 'moji:static/'.length
    const rec: Rec = {
      origin: el,
      node: el,
      kind,
      uuid: uuid ?? raw.slice(schemeLen).split(/[?#]/)[0].trim().slice(0, 8),
      broken: uuid === null,
      applied: '',
      appliedUrl: '',
      failed: false,
      loading: false,
      wrapped: false,
      meta: null,
      onError: null,
    }
    recs.push(rec)
    markRef(rec, el)
    if (kind === 'img') {
      /*
       * An image came back but cannot display (0 bytes, or image suffix but actually text):
       * degrade to a card too, rather than leaving a broken icon.
       *
       * Only count failure of 'the one we set': the moji: src emitted by marked is unreachable to
       * the browser anyway, and that error has nothing to do with whether the resource exists —
       * without this check, a good image would be sentenced to death during the placeholder
       * phase.
       */
      const onError = (): void => {
        if (disposed || !rec.appliedUrl) return
        if ((rec.origin as HTMLImageElement).getAttribute('src') !== rec.appliedUrl) return
        rec.failed = true
        render(rec)
      }
      rec.onError = onError
      el.addEventListener('error', onError)
    }
  }

  /* ---------- Repaint ---------- */

  /**
   * Read cache synchronously → set src directly; otherwise placeholder + async read. On
   * return, the cache notifies (see subscribeImages in learn/images), and repaint runs
   * through again.
   */
  const render = (rec: Rec): void => {
    if (disposed) return
    // Only count elements still attached to this doc: after body rebuild, old nodes are detached (the user cannot see them,
    // editing them further is pointless); the caller drops this record on repaint
    if (!root.contains(rec.node)) return
    const view = current
    if (!view) {
      // Resolver not registered yet: hang the image as a placeholder first (most references are illustrations). Rerun when the registry changes
      if (rec.kind === 'img') showLoading(rec)
      return
    }

    const res = rec.broken ? null : view.resource(rec.uuid)
    if (rec.kind === 'img' && res && isImageExt(res.ext) && !rec.failed) {
      const url = view.cachedUrl(rec.uuid)
      if (url) {
        showImage(rec, url, res)
        return
      }
      showLoading(rec)
      if (!rec.loading) {
        rec.loading = true
        void view.loadUrl(rec.uuid).then(
          (got) => {
            rec.loading = false
            // No need to set src on success here: bytes entering the cache notify, and repaint attaches it
            if (!got) missFile(rec)
          },
          () => {
            rec.loading = false
            missFile(rec)
          },
        )
      }
      return
    }
    showCard(rec, res)
  }

  /* ---------- Three shapes ---------- */

  /**
   * Make sure the image sits inside its shell (`span.moji-static-imgwrap`) and return that shell.
   *
   * Idempotent: the placeholder phase already wrapped it, a cache hit wraps it here. The shell is
   * a <span> because marked puts the image inside a <p> — a <figure> there would be invalid
   * nesting and gets reparsed on export.
   */
  const ensureFrame = (rec: Rec, img: HTMLImageElement): HTMLElement => {
    if (rec.node !== img && rec.node.contains(img)) return rec.node
    const frame = doc.createElement('span')
    frame.className = IMG_WRAP
    img.replaceWith(frame)
    frame.appendChild(img)
    rec.wrapped = true
    markRef(rec, frame)
    return frame
  }

  /** Inline image: attach directly if it is in the cache */
  const showImage = (rec: Rec, url: string, res: StaticResource | null): void => {
    if (rec.applied === 'img') return
    rec.applied = 'img'
    rec.appliedUrl = url
    const img = imageOf(rec)
    if (!img) return
    img.classList.add(IMG)
    img.src = url

    /*
     * Settle into a figure: centered block + the picture's name in small type underneath.
     *
     * Why wrap the image instead of styling <img> directly: a caption needs a sibling (a
     * replaced element cannot carry generated content), and the shell around a loading image is
     * already the natural place for it. The wrapper is a <span> on purpose — marked puts the
     * image inside a <p>, where a <figure>/<figcaption> would be invalid nesting and would get
     * reparsed when the document is exported.
     */
    const frame = ensureFrame(rec, img)
    frame.classList.remove(IMG_LOADING)
    frame.classList.add(IMG_FIGURE)
    frame.querySelector('.' + HINT)?.remove()
    setCaption(doc, frame, captionOf(img, res))
  }

  /**
   * Placeholder: gray background + 'reading…'.
   *
   * Why wrap a shell instead of styling <img> directly: <img> is a replaced element, pseudo-
   * elements cannot be drawn on it, and there is no picture during the placeholder phase —
   * text can only go outside it.
   */
  const showLoading = (rec: Rec): void => {
    if (rec.applied === 'loading') return
    rec.applied = 'loading'
    if (rec.wrapped) return
    const img = rec.node as HTMLImageElement
    const wrap = doc.createElement('span')
    wrap.className = IMG_WRAP + ' ' + IMG_LOADING
    img.classList.add(IMG)
    // Do not let the browser parse moji: — that leaves a broken icon, and this is exactly where we want a placeholder
    img.removeAttribute('src')
    img.replaceWith(wrap)
    wrap.appendChild(img)
    const hint = doc.createElement('span')
    hint.className = HINT
    hint.textContent = t('Reading...')
    wrap.appendChild(hint)
    rec.wrapped = true
    markRef(rec, wrap)
  }

  /** File card: non-image resource, unknown uuid, missing file, and all [text](moji:static/…) shapes */
  const showCard = (rec: Rec, res: StaticResource | null): void => {
    if (rec.kind === 'a') {
      styleLink(rec, res)
      return
    }
    const key = res
      ? 'card:' + res.uuid + ':' + res.ext + ':' + res.name + ':' + res.bytes + (rec.failed ? ':x' : '')
      : 'none:' + rec.uuid
    if (rec.applied === key) return
    rec.applied = key

    const alt = (rec.origin.getAttribute('alt') ?? '').trim()
    const box = doc.createElement('span')
    box.className = CARD + ' ' + CARD_FILE + (res && !rec.failed ? '' : ' ' + CARD_MISSING)
    if (res && !rec.failed) {
      box.appendChild(icon(doc, res.ext))
      box.appendChild(text(doc, NAME, res.name))
      box.appendChild(text(doc, SIZE, formatBytes(res.bytes)))
      box.title = [fileNameOf(res), alt, res.description].filter(Boolean).join(' · ')
    } else if (res) {
      /** In the list but not on disk: this is 'file absent', a different case from 'uuid never registered' */
      box.appendChild(icon(doc, res.ext))
      box.appendChild(text(doc, NAME, res.name))
      box.appendChild(text(doc, NOTE, t('File missing')))
      box.title = [fileNameOf(res), alt, t('The file is not in the resource folder')].filter(Boolean).join(' · ')
    } else {
      box.appendChild(icon(doc, '?'))
      if (alt) box.appendChild(text(doc, NAME, alt))
      box.appendChild(text(doc, NOTE, rec.uuid ? t('Resource not found · {0}', rec.uuid) : t('Resource not found')))
      box.title = rec.uuid
        ? t('Resource not found: {0} (the manifest has no such reference)', rec.uuid)
        : t('Resource not found (the manifest has no such reference)')
    }
    rec.node.replaceWith(box)
    markRef(rec, box)
  }

  /**
   * <a> card: add styling + append metadata after the link text.
   *
   * The link text is the author's (or model's) note and is always preserved — the card only
   * adds 'what file, how large'; it does not rewrite their words.
   */
  const styleLink = (rec: Rec, res: StaticResource | null): void => {
    const key = res
      ? 'a:' + res.uuid + ':' + res.ext + ':' + res.name + ':' + res.bytes
      : 'a-none:' + rec.uuid
    if (rec.applied === key) return
    rec.applied = key

    const a = rec.node
    a.classList.add(CARD)
    a.classList.toggle(CARD_MISSING, !res)
    rec.meta?.remove()
    const meta = doc.createElement('span')
    meta.className = META
    if (res) {
      meta.appendChild(icon(doc, res.ext))
      meta.appendChild(text(doc, SIZE, formatBytes(res.bytes)))
      /** Append a real file name beyond the link text (visible on hover): a mismatch shows at a glance whether the reference is wrong */
      if (!a.getAttribute('title')?.trim()) {
        a.title = [fileNameOf(res), res.description].filter(Boolean).join(' · ')
      }
    } else {
      meta.appendChild(text(doc, NOTE, rec.uuid ? t('Resource not found · {0}', rec.uuid) : t('Resource not found')))
    }
    a.appendChild(meta)
    rec.meta = meta
  }

  /** Bytes unreadable (file deleted / moved): settle as a card, no retry */
  const missFile = (rec: Rec): void => {
    if (disposed || rec.failed) return
    rec.failed = true
    rec.applied = ''
    render(rec)
  }

  /* ---------- Subscribe: rerun when an image enters the cache, or the resolver changes ---------- */

  const repaint = (): void => {
    if (disposed) return
    for (let i = recs.length - 1; i >= 0; i--) {
      const rec = recs[i]
      if (!root.contains(rec.node)) {
        recs.splice(i, 1)
        continue
      }
      render(rec)
    }
  }

  let offLoad: (() => void) | null = null
  /** Resubscribe on every registry change: the new view has its own subscription source */
  const bindView = (): void => {
    offLoad?.()
    offLoad = null
    if (current) offLoad = current.subscribe(repaint)
  }
  const onViewChange = (): void => {
    if (disposed) return
    bindView()
    repaint()
  }

  /* ---------- Click: cards and links both locate in the file manager ---------- */

  const onClick = (e: Event): void => {
    const target = e.target
    if (!(target instanceof Element)) return
    const el = target.closest('[' + REF_ATTR + ']')
    if (!el || !root.contains(el)) return
    // The moji: protocol itself is meaningless (in Electron it would become a doomed navigation); block it all
    e.preventDefault()
    const uuid = el.getAttribute(REF_ATTR)
    if (uuid) current?.reveal(uuid)
  }

  listeners.add(onViewChange)
  if (recs.length) root.addEventListener('click', onClick)
  bindView()
  repaint()

  return () => {
    disposed = true
    listeners.delete(onViewChange)
    offLoad?.()
    offLoad = null
    root.removeEventListener('click', onClick)
    for (const rec of recs) if (rec.onError) rec.origin.removeEventListener('error', rec.onError)
    recs.length = 0
  }
}

/* ---------- Small helpers ---------- */

const icon = (doc: Document, ext: string): HTMLElement => {
  const el = doc.createElement('span')
  el.className = ICON
  /** Give a generic marker to resources without a suffix; do not leave an empty slot */
  el.textContent = (ext || 'file').toUpperCase()
  return el
}

const text = (doc: Document, className: string, value: string): HTMLElement => {
  const el = doc.createElement('span')
  el.className = className
  el.textContent = value
  return el
}

/**
 * What to print under a settled image: the author's own caption (the Markdown alt text) first —
 * that is the sentence written for this spot — falling back to the resource's caption, then its
 * display name. Always something, never an empty line.
 */
const captionOf = (img: HTMLImageElement, res: StaticResource | null): string => {
  const alt = (img.getAttribute('alt') ?? '').replace(/\s+/g, ' ').trim()
  if (alt) return alt.slice(0, 120)
  const own = ((res?.caption ?? '') || (res?.name ?? '')).replace(/\s+/g, ' ').trim()
  return own.slice(0, 120)
}

/** Attach or update the small caption line under an image (idempotent: repaint must not stack them) */
const setCaption = (doc: Document, frame: HTMLElement, caption: string): void => {
  if (!caption) return
  const existing = frame.querySelector<HTMLElement>('.' + IMG_CAPTION)
  if (existing) {
    if (existing.textContent !== caption) existing.textContent = caption
    return
  }
  const el = doc.createElement('span')
  el.className = IMG_CAPTION
  el.textContent = caption
  frame.appendChild(el)
}

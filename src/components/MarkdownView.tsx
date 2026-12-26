import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import type { Annotation } from '../learn/types'
import { endAnnotationPreview } from '../lib/annotation'
import { annotationAnchorKey, annotationAnchorOf, annotationDomKey } from '../learn/annotationModel'
import { serializeStyle } from '../lib/annotationStyle'
import { DOC_TW_CLASS, hydrateDocTailwind } from '../lib/docTailwind'
import { hydrateDocImages, type LocalImageResolver } from '../lib/docImages'
import {
  markLearnLinks,
  markdownPathFromHref,
  tryLearnLinkFromEvent,
  tryLocalFileFromEvent,
  tryMarkdownPathFromEvent,
  tryNodeLinkFromEvent,
  trySuperLinkFromEvent,
} from '../lib/nodeLink'
import { localFileHref, localPathFromHref } from '../lib/localUrl'
import { tryAliasLinkFromEvent } from '../lib/aliasLink'
import { tryVideoLinkFromEvent } from '../lib/videoLink'
import { isExternalHref, openWebLink } from '../lib/externalLink'
import { hydrateChipTokens } from '../lib/docChip'
import { flashHeading } from '../lib/headingFlash'
import { headingJumpTarget, headingSlug, headingsOf } from '../lib/outline'
import { smoothScrollTo } from '../lib/smoothScroll'
import { hydrateDocumentFences } from '../lib/documentFences'
import { hydrateLatexMath } from '../lib/latex/hydrate'
import { hydrateStaticFiles } from '../lib/staticView'
import { hydrateAliasImages } from '../lib/aliasImages'
import { normalizeKey } from '../learn/v4/view'
import { bindSurface, mountExtras, patchExtras } from '../lib/contentSurface'
import { countFollowUps } from '../../shared/understandFollowUp'
import { planDocChunks, totalEstimatedHeight, type DocChunk } from '../lib/docChunks'
import { DOC_CONTENT_MOUNTED } from '../lib/docRenderEvents'

interface Props {
  /** HTML produced by renderNote / renderInline */
  html: string
  /** The owning knowledge node ID, used to bind components (e.g. AIQA) to a specific node on mount */
  nodeId?: string
  /** "Look up" / "annotate": after rendering, wrap terms in a dashed style on the DOM (source text untouched) */
  annotations?: Annotation[]
  /**
   * The Markdown source this HTML corresponds to. The document page passes it so doc anchors
   * can be restored precisely from source ranges; renderers without source (chat bubbles,
   * exam papers, etc.) do not pass it, and old data falls back to the term fallback.
   */
  annotationSource?: string
  /**
   * Normalized key set of nodes already existing in the current target.
   * `moji:learn` links look different accordingly: "created" (click to jump) vs "not
   * created" (click to create).
   */
  knownConceptKeys?: Set<string>
  className?: string
  /**
   * Whether this piece of body is in view right now. Hidden resident tabs do not build the whole
   * DOM, nor lay it out under display:none; on switch-back, only the first piece mounts first,
   * the rest are filled in when idle.
   */
  active?: boolean
  /**
   * Whether to mount the body in shards (teaching doc tab). Default false: chat bubbles, print
   * preview, exam analysis still mount everything at once, semantics exactly as before.
   */
  progressive?: boolean
  /**
   * Local image resolver (see lib/docImages): relative-path / file:/// <img> in docs (images
   * sit beside the doc's own directory) are read into bytes and pasted as data URLs. Omit this
   * to leave such references alone — renderers with no "document directory" concept (chat
   * bubbles, exam papers) do not pass it.
   */
  resolveLocalImage?: LocalImageResolver
}

function sameConceptKeys(a?: Set<string>, b?: Set<string>): boolean {
  if (a === b) return true
  if (!a || !b) return false
  if (a.size !== b.size) return false
  for (const k of a) {
    if (!b.has(k)) return false
  }
  return true
}

function sameAnnotations(a?: Annotation[], b?: Annotation[]): boolean {
  if (a === b) return true
  if (!a || !b) return false
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (
      annotationDomKey(x) !== annotationDomKey(y) ||
      annotationAnchorKey(annotationAnchorOf(x)) !== annotationAnchorKey(annotationAnchorOf(y)) ||
      x.term !== y.term ||
      x.body !== y.body ||
      x.kind !== y.kind ||
      serializeStyle(x.style) !== serializeStyle(y.style) ||
      (x.thread?.length ?? 0) !== (y.thread?.length ?? 0)
    ) {
      return false
    }
  }
  return true
}

function areMarkdownPropsEqual(prev: Props, next: Props): boolean {
  if (prev.html !== next.html) return false
  if (prev.annotationSource !== next.annotationSource) return false
  if (prev.nodeId !== next.nodeId) return false
  if (prev.className !== next.className) return false
  if (prev.active !== next.active) return false
  if (prev.progressive !== next.progressive) return false
  if (prev.resolveLocalImage !== next.resolveLocalImage) return false
  if (!sameAnnotations(prev.annotations, next.annotations)) return false
  if (!sameConceptKeys(prev.knownConceptKeys, next.knownConceptKeys)) return false
  return true
}

interface DocBuild {
  html: string
  el: HTMLDivElement
  chunks: DocChunk[]
  next: number
  finished: boolean
  cleanups: Array<() => void>
}

/** After the first piece mounts, notify outline/notes: they cannot rely on React's html change alone */
function notifyDocContent(el: HTMLDivElement): void {
  el.dispatchEvent(new CustomEvent(DOC_CONTENT_MOUNTED, { bubbles: true }))
}

const MarkdownView = memo(function MarkdownView({
  html,
  nodeId,
  annotations,
  annotationSource,
  knownConceptKeys,
  className,
  active = true,
  progressive = false,
  resolveLocalImage,
}: Props) {
  const ref = useRef<HTMLDivElement | null>(null)
  /**
   * The annotations actually landed on the DOM last round: the comparison baseline for patches.
   *
   * Hydrate reruns whenever the body is rebuilt or shards are filled; annotations do not go
   * through incremental patches before shards finish mounting, so spans are not marked at wrong
   * positions on a half-written DOM.
   */
  const appliedRef = useRef<Annotation[]>([])
  const hydratedRef = useRef(false)
  const buildRef = useRef<DocBuild | null>(null)

  // Async shard fill and async hydrate both read the latest value; cannot close over the frame mounting started
  const annotationsRef = useRef(annotations)
  annotationsRef.current = annotations
  const sourceRef = useRef(annotationSource)
  sourceRef.current = annotationSource
  const resolverRef = useRef(resolveLocalImage)
  resolverRef.current = resolveLocalImage

  // Compare by content, so the parent's re-renders do not remount images each time.
  // kind and style must be included: a style-only change must remount too, otherwise the mark does not update.
  // occurrence (which occurrence) must be included too: if it changed, the mark must move elsewhere, remount required.
  const annoKey = useMemo(
    () =>
      annotations?.length
        ? JSON.stringify(
            annotations.map((a) => [
              annotationDomKey(a),
              annotationAnchorKey(annotationAnchorOf(a)),
              a.term,
              a.body,
              a.kind ?? 'understand',
              serializeStyle(a.style),
              countFollowUps(a.thread),
            ]),
          )
        : '',
    [annotations],
  )
  // Known-concept set signature: relabel link appearance when content changes (body not rebuilt anymore)
  const learnSig = useMemo(
    () => (knownConceptKeys?.size ? [...knownConceptKeys].sort().join('\u0001') : ''),
    [knownConceptKeys],
  )
  const learnSigRef = useRef(learnSig)
  learnSigRef.current = learnSig

  const destroyBuild = () => {
    const build = buildRef.current
    buildRef.current = null
    hydratedRef.current = false
    appliedRef.current = []
    if (build) {
      for (let i = build.cleanups.length - 1; i >= 0; i -= 1) {
        try {
          build.cleanups[i]!()
        } catch (err) {
          console.warn('[MarkdownView] cleanup failed', err)
        }
      }
      build.cleanups = []
    }
    const el = ref.current
    if (el) {
      el.replaceChildren()
      el.style.removeProperty('min-height')
    }
  }

  /**
   * Shards hydrate in a detached container first: no layout, no width yet; diagrams/charts wait
   * until mounted into the document to measure. Nodes move into the body along with their
   * listeners, so no event is lost.
   */
  const hydrateChunk = (build: DocBuild, temp: HTMLElement) => {
    hydrateDocTailwind(temp)
    normalizeLocalFileHrefs(temp)
    markLearnLinks(temp, knownFrom(learnSigRef.current))
    const add = (fn: (() => void) | void) => {
      if (typeof fn === 'function') build.cleanups.push(fn)
    }
    add(hydrateDocumentFences(temp))
    add(hydrateLatexMath(temp))
    const resolver = resolverRef.current
    if (resolver) add(hydrateDocImages(temp, resolver))
  }

  const mountNextChunk = (build: DocBuild) => {
    const chunk = build.chunks[build.next]
    if (!chunk) {
      finishBuild(build)
      return
    }
    const temp = document.createElement('div')
    for (const node of chunk.nodes) temp.appendChild(node)
    hydrateChunk(build, temp)
    if (buildRef.current !== build) return
    const frag = document.createDocumentFragment()
    while (temp.firstChild) frag.appendChild(temp.firstChild)
    build.el.appendChild(frag)
    build.next += 1
  }

  const finishBuild = (build: DocBuild) => {
    if (build.finished || buildRef.current !== build) return
    build.finished = true
    const el = build.el
    const parsed = annotationsRef.current ?? []
    appliedRef.current = parsed
    const add = (fn: (() => void) | void) => {
      if (typeof fn === 'function') build.cleanups.push(fn)
    }
    // Annotations must be applied only after the whole DOM is in place: the doc anchor's source range and the occurrence of the same term
    // both depend on the complete body. Other fences/formulas were already handled when shards mounted.
    add(mountExtras(el, parsed, sourceRef.current ?? undefined))
    markLearnLinks(el, knownFrom(learnSigRef.current))
    add(hydrateStaticFiles(el))
    add(hydrateAliasImages(el))
    add(hydrateChipTokens(el))
    hydrateDocTailwind(el)
    el.style.removeProperty('min-height')
    // Content render layer: bind ranges only when the whole DOM is ready (doc anchor and occurrence both depend on the complete body,
    // and annotations are mounted after this step, so the bound elements include both the body and the annotation wrapper spans)
    if (sourceRef.current) bindSurface(el, sourceRef.current)
    hydratedRef.current = true
    notifyDocContent(el)
  }

  /**
   * Non-shard path: the same "one innerHTML + full hydrate" as before the refactor. Chat
   * bubbles, exam papers, print preview all go through here; semantics must not change because
   * of the teaching-doc performance optimization.
   */
  const hydrateFull = (el: HTMLDivElement): (() => void) => {
    const cleanups: Array<() => void> = []
    const add = (fn: (() => void) | void) => {
      if (typeof fn === 'function') cleanups.push(fn)
    }
    hydrateDocTailwind(el)
    normalizeLocalFileHrefs(el)
    add(mountExtras(el, annotationsRef.current ?? [], sourceRef.current ?? undefined))
    markLearnLinks(el, knownFrom(learnSigRef.current))
    add(hydrateDocumentFences(el))
    add(hydrateLatexMath(el))
    add(hydrateStaticFiles(el))
    add(hydrateAliasImages(el))
    add(hydrateChipTokens(el))
    appliedRef.current = annotationsRef.current ?? []
    if (sourceRef.current) bindSurface(el, sourceRef.current)
    hydratedRef.current = true
    return () => {
      for (let i = cleanups.length - 1; i >= 0; i -= 1) {
        try {
          cleanups[i]!()
        } catch (err) {
          console.warn('[MarkdownView] cleanup failed', err)
        }
      }
      cleanups.length = 0
      hydratedRef.current = false
      appliedRef.current = []
    }
  }

  /**
   * Body rebuild: mount only the first piece synchronously.
   *
   * Previously this was el.innerHTML = html, stuffing the whole article into the DOM at once;
   * when a tab switched back from display:none, the browser had to do a first Layout for a
   * subtree already holding tens of thousands of layout objects (1.84s single pass in the trace).
   * Now the first piece is small, the rest are filled in when idle, and the scrollbar is held by
   * an estimated height meanwhile.
   */
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    destroyBuild()

    if (!progressive) {
      el.innerHTML = html
      el.style.removeProperty('min-height')
      return hydrateFull(el)
    }

    const chunks = planDocChunks(html, el.ownerDocument)
    if (!chunks.length) return

    const build: DocBuild = {
      html,
      el,
      chunks,
      next: 0,
      finished: false,
      cleanups: [],
    }
    buildRef.current = build
    el.replaceChildren()
    // The estimated total height only keeps the scrollbar from collapsing from a full article to a stub during shard loading; removed once mounted
    el.style.minHeight = `${totalEstimatedHeight(chunks)}px`
    mountNextChunk(build)
    if (build.next >= chunks.length) finishBuild(build)
    else if (active) notifyDocContent(el)

    return () => {
      destroyBuild()
    }
    // active is not in deps: switching tabs must not rebuild the body, it only affects the shard-fill effect below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html, progressive])

  /**
   * Fill remaining shards only when the current tab is visible.
   *
   * Do not keep adding to the DOM under display:none: no layout anyway, and switching back
   * becomes a full re-layout, all for nothing.
   */
  useLayoutEffect(() => {
    const build = buildRef.current
    const el = ref.current
    if (!progressive || !active || !build || !el) return
    if (build.finished || build.next >= build.chunks.length) {
      finishBuild(build)
      notifyDocContent(el)
      return
    }

    notifyDocContent(el)
    let cancelled = false
    let cancel: (() => void) | null = null
    const schedule = () => {
      if (cancelled || buildRef.current !== build) return
      const run = () => {
        if (cancelled || buildRef.current !== build) return
        mountNextChunk(build)
        if (build.next >= build.chunks.length) {
          finishBuild(build)
          return
        }
        schedule()
      }
      const ric = (
        window as unknown as {
          requestIdleCallback?: (cb: () => void, opts: { timeout: number }) => number
          cancelIdleCallback?: (id: number) => void
        }
      )
      if (ric.requestIdleCallback) {
        const id = ric.requestIdleCallback(run, { timeout: 250 })
        cancel = () => ric.cancelIdleCallback?.(id)
      } else {
        const id = window.setTimeout(run, 16)
        cancel = () => window.clearTimeout(id)
      }
    }
    schedule()
    return () => {
      cancelled = true
      cancel?.()
      cancel = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, html, progressive])

  /**
   * ② Annotation path: the body is unchanged, only the changed spots are patched on (added /
   * restyled / reworded / deleted / moved).
   */
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !hydratedRef.current) return
    const next = annotations ?? []
    // Preview session closes out first: the body is not rebuilt; spans temporarily wrapped during preview and preview values written into inline styles
    // stay in the document and must be restored before the patch writes in the "real saved styles".
    endAnnotationPreview()
    patchExtras(el, appliedRef.current, next, annotationSource)
    // The patch inserted new wrapper spans into the body: rebind ranges once so new elements carry the source index
    if (annotationSource) bindSurface(el, annotationSource)
    appliedRef.current = next
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [annoKey])

  /**
   * ③ Learning-set change: only relabel the created/not-created appearance of `moji:learn`
   * links; not a single character of the body is touched.
   */
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    markLearnLinks(el, knownFrom(learnSig))
  }, [learnSig])

  /**
   * ④ Local images: <img> beside the document (relative path, or file:/// inside the data tree)
   * are read into bytes and pasted as data URL (see the note in lib/docImages — the production
   * CSP does not allow file:, this is the fix for "document resources fail to load"). Shards
   * were already hydrated when mounted; one full-root scan is kept here to handle resolver
   * identity changes and omissions in mounted shards. The function tracks progress per element,
   * repeated calls are idempotent no-ops.
   */
  useEffect(() => {
    const el = ref.current
    if (!el || !resolveLocalImage) return
    return hydrateDocImages(el, resolveLocalImage)
  }, [html, resolveLocalImage])

  return (
    <div
      ref={ref}
      data-node-id={nodeId}
      /*
       * Scope class: Tailwind utility classes in the document apply only within this subtree
       * (see lib/docTailwind). It follows every place the body renders, so components referenced
       * inside chat bubbles get their styles matched too.
       */
      className={className ? className + ' ' + DOC_TW_CLASS : DOC_TW_CLASS}
      onClick={(e) => {
        /*
         * Anchor links (`[text](#heading)`): scroll to the corresponding heading in the body.
         *
         * Why not rely on the browser default: marked generates no id for headings, and the body
         * DOM gets rewritten wholesale by the annotation layer, so ids written on headings do not
         * survive. Here the href is compared live against each heading's slug (see headingSlug
         * in lib/outline); on match, smooth-scroll there; headings with a hand-written
         * `id="…"` are found by id first, anything writeable counts.
         */
        const anchorEl = e.target instanceof Element ? e.target.closest('a[href^="#"]') : null
        if (anchorEl) {
          e.preventDefault()
          jumpToAnchor(ref.current, decodeAnchorHref(anchorEl.getAttribute('href') ?? ''))
          return
        }
        // All link types prevent default (the custom protocol itself means nothing); execute whichever matches:
        // unyra:learn create/jump to child node, unyra:nodes open node tab, unyra:super jump to a super doc,
        // unyra:video open video, unyra:file open the local file in-app, unyra:alias resolve @files / @docs
        if (
          tryVideoLinkFromEvent(e) ||
          trySuperLinkFromEvent(e) ||
          tryLearnLinkFromEvent(e) ||
          tryNodeLinkFromEvent(e) ||
          tryAliasLinkFromEvent(e) ||
          tryLocalFileFromEvent(e)
        ) {
          e.preventDefault()
          return
        }
        /*
         * Relative links to another markdown (`[docs/README.md](docs/README.md)`): intercepted
         * and turned into "open the corresponding tab"; internal/external file split in
         * useLinkHandlers.
         */
        const pathAnchor = e.target instanceof Element ? e.target.closest('a[href]') : null
        if (pathAnchor && markdownPathFromHref(pathAnchor.getAttribute('href'))) {
          e.preventDefault()
          tryMarkdownPathFromEvent(e)
          return
        }
        /*
         * External links (http/https/mailto): per user settings, open in an in-app browser tab
         * when possible; only special protocols (e.g. mailto:) or unregistered handlers fall
         * back to the external system browser.
         */
        const target = e.target instanceof Element ? e.target.closest('a[href]') : null
        const href = target?.getAttribute('href') ?? ''
        if (href && isExternalHref(href)) {
          e.preventDefault()
          openWebLink(href)
        }
      }}
    />
  )
}, areMarkdownPropsEqual)

export default MarkdownView

/**
 * Predicate for "does this term already have a node": restore the set from the signature;
 * the effect depends only on the signature, its single source
 */
function knownFrom(learnSig: string): (term: string) => boolean {
  const known = learnSig ? new Set(learnSig.split('\u0001')) : null
  return (term) => (known ? known.has(normalizeKey(term)) : false)
}

/**
 * Rewrite local-path hrefs on hand-written `<a>` in the body to the in-app `unyra:file/…`
 * scheme. Links emitted by the Markdown pipeline were already converted at parse time; this
 * catches anchors written straight into HTML blocks (whose source bypasses the link renderer).
 */
function normalizeLocalFileHrefs(root: ParentNode): void {
  for (const anchor of Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
    const raw = anchor.getAttribute('href') ?? ''
    const abs = localPathFromHref(raw)
    if (!abs) continue
    const href = localFileHref(abs)
    if (href && href !== raw) anchor.setAttribute('href', href)
  }
}

/** The part after the `#` in an href; percent-encoded or not, both are accepted */
function decodeAnchorHref(raw: string): string {
  const value = raw.replace(/^#/, '')
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** Gap from the target heading to the container top on landing: same number as outline jump (JUMP_GAP in useDocView) */
const ANCHOR_GAP = 16

/** The nearest vertical scroll container around the target heading: the anchor scrolls that one (the body itself does not scroll; the outer pane does) */
function scrollParentOf(el: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = el.parentElement
  while (node) {
    const oy = getComputedStyle(node).overflowY
    if ((oy === 'auto' || oy === 'scroll') && node.scrollHeight > node.clientHeight) return node
    node = node.parentElement
  }
  return null
}

/**
 * Scroll to the heading in the body whose slug (or hand-written id) matches, and flash the
 * heading once in place — same feel as outline jump (jumpTo in useDocView): eased scroll +
 * flashHeading. Find by id first (hand-written `<h2 id="…">`), then compare slug against the
 * heading text; if neither matches, stay quiet silently — a wrong anchor is not worth
 * interrupting reading for.
 */
function jumpToAnchor(container: HTMLElement | null, id: string): void {
  if (!container || !id) return
  let target: HTMLElement | null = null
  try {
    target = container.querySelector<HTMLElement>('#' + CSS.escape(id))
  } catch {
    target = null
  }
  if (!target) {
    for (const head of headingsOf(container)) {
      if (headingSlug(head.textContent ?? '') === id.toLowerCase()) {
        target = head
        break
      }
    }
  }
  if (!target) return
  const box = scrollParentOf(target)
  if (!box) {
    // No scrollable ancestor (preview laid out directly on the page): fall back to the browser's own smooth scroll
    target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    flashHeading(target)
    return
  }
  smoothScrollTo(
    box,
    () => (target ? headingJumpTarget(box, target, ANCHOR_GAP) : box.scrollTop),
    () => flashHeading(target),
  )
}

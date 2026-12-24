/**
 * Inline open-book highlighter for the main window.
 *
 * The learner answers in the standalone exam window while the main window keeps the material
 * browsable. This layer finds every occurrence of the paper's accepted answer strings inside the
 * **rendered document body** — the same DOM layer that owns selection and the gloss tip — and wraps
 * each occurrence in a span. The span gets the seal font colour and a breathing text-shadow; it is
 * not a viewport overlay and it never paints on top of unrelated pages such as the glossary tab.
 *
 * Why inline spans instead of the old fixed rectangles: the user asked for font-colour breathing,
 * not a translucent background, and rectangles were appended to `document.body`, so they stayed
 * visible even after the learner switched away from the document. Wrapping the actual text keeps
 * every highlight inside its rendering surface and lets the text itself animate.
 *
 * Two scan targets:
 * - the host DOM (`[data-file-pane]`, the active teaching-doc pane / rendered body, and
 *   `[data-delivery-preview]`);
 * - same-origin preview iframes (HTML preview uses `sandbox="allow-same-origin"`, no scripts).
 *   Their spans are wrapped inside the frame document.
 * Opaque iframes (SuperDoc) are handled by `openBookFrame.ts`, which posts picked text back.
 */
import { useEffect, useMemo, useRef } from 'react'
import { native } from '../../lib/native'

export interface OpenBookHighlightAnswer {
  questionId: string
  text: string
}

interface Hit {
  range: Range
  answer: string
  questionId: string
  /** Host root that owns the range; absent for ranges inside an iframe. */
  root?: HTMLElement
  frame?: HTMLIFrameElement
}

interface FrameBinding {
  doc: Document
  onClick: (e: MouseEvent) => void
  observer: MutationObserver
}

interface Interval {
  start: number
  end: number
  answer: string
  questionId: string
}

const PREVIEW_SELECTOR =
  '[data-file-pane], [data-doc-pane="active"], [data-delivery-preview], [data-openbook-scan]'
const HIT_SELECTOR = '[data-openbook-hit]'
const FRAME_HIT_SELECTOR = '[data-moji-openbook-hit]'
const FRAME_STYLE_ID = '__moji_openbook_style'
const SKIP_SELECTOR =
  'script, style, noscript, textarea, input, select, option, button, [role="button"], nav, header, footer, [aria-hidden="true"], [contenteditable]:not([contenteditable="false"]), [data-openbook-highlight-layer], [data-exam-preview], [data-openbook-question], [data-openbook-hit]'

function visible(el: Element): boolean {
  // Resident document panes stay mounted with `content-visibility:hidden`; they still have layout
  // boxes, so getClientRects alone would treat them as visible and wrap text in a hidden document.
  if (el.closest('[data-doc-pane="idle"], .doc-pane-idle, [hidden], [aria-hidden="true"]')) return false
  if (!el.getClientRects().length) return false
  const win = el.ownerDocument.defaultView ?? window
  const style = win.getComputedStyle(el)
  return style.visibility !== 'hidden' && style.display !== 'none'
}

function previewRoots(): HTMLElement[] {
  const roots = Array.from(document.querySelectorAll<HTMLElement>(PREVIEW_SELECTOR)).filter(
    (el) => visible(el) && !el.closest('[data-exam-preview]'),
  )
  /*
   * Teaching docs expose both the whole reading pane and the rendered body; without this the same
   * answer would be wrapped twice (once from each root). Keep the deepest root so the body's
   * rendered text wins over a pane that also contains titles / the outline.
   */
  return roots.filter((el) => !roots.some((other) => other !== el && el.contains(other)))
}

function safeFrameDoc(frame: HTMLIFrameElement): Document | null {
  try {
    const doc = frame.contentDocument
    return doc && doc.body ? doc : null
  } catch {
    return null
  }
}

function localFrame(frame: HTMLIFrameElement): boolean {
  return frame.hasAttribute('srcdoc') || /^(blob:|data:|about:)/i.test(frame.src)
}

interface Segment {
  node: Text
  start: number
  end: number
}

/**
 * Build one text index per preview root. Joining all text nodes lets an answer that spans several
 * inline spans (very common in DOCX / rich HTML) still match; the segment offsets map a match back
 * to concrete text-node positions for `Range`.
 */
function textIndex(root: HTMLElement): { text: string; segments: Segment[] } {
  const doc = root.ownerDocument ?? document
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement
      if (!parent || parent.closest(SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT
      if (!visible(parent)) return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_ACCEPT
    },
  })
  const segments: Segment[] = []
  let text = ''
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const t = node as Text
    const value = t.nodeValue ?? ''
    if (!value) continue
    segments.push({ node: t, start: text.length, end: text.length + value.length })
    text += value
  }
  return { text, segments }
}

function locate(segments: Segment[], index: number): { node: Text; offset: number } | null {
  for (const seg of segments) {
    if (index >= seg.start && index < seg.end) {
      return { node: seg.node, offset: index - seg.start }
    }
  }
  const last = segments[segments.length - 1]
  if (last && index === last.end) return { node: last.node, offset: last.node.nodeValue?.length ?? 0 }
  return null
}

function collectHits(answers: OpenBookHighlightAnswer[]): Hit[] {
  const unique = new Map<string, OpenBookHighlightAnswer>()
  for (const a of answers) {
    const text = a.text.trim()
    if (!text) continue
    if (!unique.has(text)) unique.set(text, { ...a, text })
  }
  if (!unique.size) return []

  const hits: Hit[] = []
  const scanRoot = (root: HTMLElement, frame?: HTMLIFrameElement) => {
    const { text, segments } = textIndex(root)
    if (!text) return
    for (const spec of unique.values()) {
      let from = 0
      while (from <= text.length - spec.text.length) {
        const at = text.indexOf(spec.text, from)
        if (at < 0) break
        const start = locate(segments, at)
        const end = locate(segments, at + spec.text.length)
        if (start && end) {
          try {
            const range = (root.ownerDocument ?? document).createRange()
            range.setStart(start.node, start.offset)
            range.setEnd(end.node, end.offset)
            if (!range.collapsed) {
              hits.push({
                range,
                answer: spec.text,
                questionId: spec.questionId,
                ...(frame ? { frame } : { root }),
              })
            }
          } catch {
            // A preview rebuilt its DOM between the walk and range creation; next scan catches it.
          }
        }
        from = at + Math.max(1, spec.text.length)
      }
    }
  }

  const seenFrames = new Set<HTMLIFrameElement>()
  for (const root of previewRoots()) {
    scanRoot(root)
    for (const frame of Array.from(root.querySelectorAll('iframe'))) {
      if (seenFrames.has(frame) || !visible(frame) || !localFrame(frame)) continue
      const doc = safeFrameDoc(frame)
      if (!doc) continue
      seenFrames.add(frame)
      scanRoot(doc.body, frame)
    }
  }
  return hits
}

/** Replace all spans this layer created with their text, restoring the renderer's original nodes. */
function clearInline(root: ParentNode): void {
  for (const span of Array.from(root.querySelectorAll<HTMLElement>(HIT_SELECTOR))) {
    const parent = span.parentNode
    if (!parent) continue
    parent.replaceChild(span.ownerDocument.createTextNode(span.textContent ?? ''), span)
    parent.normalize()
  }
}

function mergeIntervals(items: Interval[]): Interval[] {
  const merged: Interval[] = []
  for (const item of items.sort((a, b) => a.start - b.start || b.end - a.end)) {
    const last = merged[merged.length - 1]
    if (last && item.start < last.end) {
      last.end = Math.max(last.end, item.end)
    } else {
      merged.push({ ...item })
    }
  }
  return merged
}

/**
 * Wrap every range segment in a real span inside `container`.
 *
 * A range can cross several text nodes (e.g. an answer spanning `<strong>`), so each text node gets
 * its own span with the same answer. Intervals on one text node are merged before splitting, and
 * applied back-to-front so earlier offsets stay valid.
 */
function applyInline(container: HTMLElement, hits: Hit[], doc: Document): void {
  if (!hits.length) return
  const byNode = new Map<Text, Interval[]>()

  for (const hit of hits) {
    const range = hit.range
    const startNode = range.startContainer
    const endNode = range.endContainer
    if (startNode.nodeType !== Node.TEXT_NODE || endNode.nodeType !== Node.TEXT_NODE) continue
    const walker = doc.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement
        if (!parent || parent.closest(SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT
        if (!visible(parent)) return NodeFilter.FILTER_REJECT
        return NodeFilter.FILTER_ACCEPT
      },
    })
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node as Text
      if (!range.intersectsNode(text)) continue
      const start = text === startNode ? range.startOffset : 0
      const end = text === endNode ? range.endOffset : (text.nodeValue?.length ?? 0)
      if (end <= start) continue
      const list = byNode.get(text) ?? []
      list.push({ start, end, answer: hit.answer, questionId: hit.questionId })
      byNode.set(text, list)
    }
  }

  for (const [node, intervals] of byNode) {
    for (const interval of mergeIntervals(intervals).sort((a, b) => b.start - a.start)) {
      let target = node
      if (interval.end < target.length) target.splitText(interval.end)
      if (interval.start > 0) target = target.splitText(interval.start)
      const parent = target.parentNode
      if (!parent) continue
      const span = doc.createElement('span')
      span.className = 'openbook-highlight-text'
      span.setAttribute('data-openbook-hit', '')
      // The iframe stylesheet and the in-frame bridge use their own attribute; host styles use the
      // class. Setting both makes the same wrapper work in the main document and same-origin frames.
      span.setAttribute('data-moji-openbook-hit', '1')
      span.dataset.answer = interval.answer
      span.dataset.questionId = interval.questionId
      parent.insertBefore(span, target)
      span.appendChild(target)
    }
  }
}

function ensureFrameStyle(doc: Document): void {
  if (doc.getElementById(FRAME_STYLE_ID)) return
  if (!doc.head) return
  const style = doc.createElement('style')
  style.id = FRAME_STYLE_ID
  style.textContent =
    '[data-moji-openbook-hit]{color:var(--color-seal,#d0705a)!important;' +
    'text-shadow:0 0 .04em currentColor;animation:mojiOpenBookTextBreathe 2.2s ease-in-out infinite;' +
    'cursor:pointer;border-radius:2px}' +
    '[data-moji-openbook-hit]:hover{text-shadow:0 0 .18em currentColor}' +
    '@keyframes mojiOpenBookTextBreathe{0%,100%{opacity:.68;text-shadow:0 0 .02em currentColor}' +
    '50%{opacity:1;text-shadow:0 0 .32em currentColor}}' +
    '@media (prefers-reduced-motion: reduce){[data-moji-openbook-hit]{animation:none!important;opacity:1}}'
  doc.head.appendChild(style)
}

export function OpenBookHighlightLayer({
  enabled,
  answers,
}: {
  enabled: boolean
  answers: OpenBookHighlightAnswer[]
}) {
  const specs = useMemo(() => answers.filter((a) => a.text.trim()), [answers])
  const specsRef = useRef(specs)
  useEffect(() => {
    specsRef.current = specs
  }, [specs])
  const specKey = useMemo(
    () => Array.from(new Set(specs.map((a) => a.text.trim()).filter(Boolean))).sort().join('\u0000'),
    [specs],
  )

  useEffect(() => {
    if (!enabled) return
    const frameBindings = new Map<HTMLIFrameElement, FrameBinding>()
    let observer: MutationObserver | null = null
    let applying = false
    let scanTimer: number | null = null

    const sendPick = (values: string[]) => {
      const unique = Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)))
      if (!unique.length) return
      try {
        native().examHost.command({ type: 'materialPick', value: unique[0], values: unique })
      } catch {
        // No exam bridge (web build / tests): the inline highlight is still visible.
      }
      for (const value of unique) pulse(value)
    }

    const pulse = (answer: string) => {
      const mark = (root: ParentNode, selector: string) => {
        for (const el of Array.from(root.querySelectorAll<HTMLElement>(selector))) {
          if (el.dataset.answer !== answer && el.getAttribute('data-answer') !== answer) continue
          el.classList.add('openbook-highlight-picked')
          window.setTimeout(() => el.classList.remove('openbook-highlight-picked'), 420)
        }
      }
      mark(document, HIT_SELECTOR)
      for (const frame of Array.from(document.querySelectorAll('iframe'))) {
        const doc = safeFrameDoc(frame)
        if (doc) mark(doc, FRAME_HIT_SELECTOR)
      }
    }

    const detachFrame = (frame: HTMLIFrameElement) => {
      const binding = frameBindings.get(frame)
      if (!binding) return
      binding.doc.removeEventListener('click', binding.onClick, true)
      binding.observer.disconnect()
      frameBindings.delete(frame)
    }

    const onFrameClick = (e: MouseEvent) => {
      const target = e.target as Element | null
      if (!target || typeof target.closest !== 'function') return
      const hit = target.closest(FRAME_HIT_SELECTOR)
      if (!hit) return
      const answer = hit.getAttribute('data-answer')
      if (!answer) return
      e.preventDefault()
      e.stopPropagation()
      sendPick([answer])
    }

    const bindFrame = (frame: HTMLIFrameElement) => {
      const doc = safeFrameDoc(frame)
      if (!doc) return
      const existing = frameBindings.get(frame)
      if (existing?.doc === doc) return
      if (existing) detachFrame(frame)
      const binding: FrameBinding = {
        doc,
        onClick: (e) => onFrameClick(e),
        observer: new MutationObserver((records) => {
          if (records.every((r) => (r.target instanceof Element ? r.target.closest(FRAME_HIT_SELECTOR) : false))) return
          scheduleScan()
        }),
      }
      doc.addEventListener('click', binding.onClick, true)
      binding.observer.observe(doc.body, {
        subtree: true,
        childList: true,
        characterData: true,
      })
      frameBindings.set(frame, binding)
      ensureFrameStyle(doc)
    }

    const clearAllInline = () => {
      clearInline(document)
      for (const frame of Array.from(document.querySelectorAll('iframe'))) {
        const doc = safeFrameDoc(frame)
        if (doc) clearInline(doc.body)
      }
    }

    const apply = () => {
      if (applying) return
      applying = true
      observer?.disconnect()
      for (const binding of frameBindings.values()) binding.observer.disconnect()
      try {
        clearAllInline()
        const roots = previewRoots()
        const hits = collectHits(specsRef.current)
        const hostHits = new Map<HTMLElement, Hit[]>()
        const frameHits = new Map<HTMLIFrameElement, Hit[]>()
        for (const hit of hits) {
          if (hit.frame) {
            const list = frameHits.get(hit.frame) ?? []
            list.push(hit)
            frameHits.set(hit.frame, list)
          } else if (hit.root) {
            const list = hostHits.get(hit.root) ?? []
            list.push(hit)
            hostHits.set(hit.root, list)
          }
        }
        for (const root of roots) {
          const list = hostHits.get(root)
          if (list?.length) applyInline(root, list, root.ownerDocument ?? document)
        }
        for (const [frame, list] of frameHits) {
          const doc = safeFrameDoc(frame)
          if (!doc) continue
          ensureFrameStyle(doc)
          applyInline(doc.body, list, doc)
        }
        for (const frame of Array.from(document.querySelectorAll('iframe'))) {
          if (!frame.closest(PREVIEW_SELECTOR) || !localFrame(frame)) continue
          if (!safeFrameDoc(frame)) continue
          bindFrame(frame)
        }
      } finally {
        observer?.observe(document.body, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
          // Only the pane switch markers matter. Observing every class/style write would re-scan the
          // whole document on ordinary hover and transition churn.
          attributeFilter: ['data-doc-pane', 'hidden', 'aria-hidden'],
        })
        for (const binding of frameBindings.values()) {
          if (!binding.doc.body) continue
          binding.observer.observe(binding.doc.body, {
            subtree: true,
            childList: true,
            characterData: true,
          })
        }
        applying = false
      }
    }

    const scheduleScan = () => {
      if (scanTimer !== null) window.clearTimeout(scanTimer)
      scanTimer = window.setTimeout(() => {
        scanTimer = null
        apply()
      }, 220)
    }

    observer = new MutationObserver((records) => {
      if (records.every((r) => (r.target instanceof Element ? r.target.closest(HIT_SELECTOR) : false))) return
      scheduleScan()
    })

    const onClick = (e: MouseEvent) => {
      const target = e.target
      if (!(target instanceof Element)) return
      const hit = target.closest(HIT_SELECTOR)
      if (!hit) return
      const answer = hit.getAttribute('data-answer')
      if (!answer) return
      e.preventDefault()
      e.stopPropagation()
      sendPick([answer])
    }

    const onFramePick = (ev: MessageEvent) => {
      const data = ev.data as { __mojiOpenBook?: boolean; type?: unknown; value?: unknown; values?: unknown } | null
      if (!data || data.__mojiOpenBook !== true || data.type !== 'pick') return
      const sourceFrame = Array.from(document.querySelectorAll('iframe')).find(
        (frame) => localFrame(frame) && frame.closest(PREVIEW_SELECTOR) && frame.contentWindow === ev.source,
      )
      if (!sourceFrame) return
      const values = Array.isArray(data.values)
        ? data.values.filter((value): value is string => typeof value === 'string')
        : typeof data.value === 'string'
          ? [data.value]
          : []
      if (!values.length) return
      sendPick(values)
    }

    document.addEventListener('click', onClick, true)
    window.addEventListener('message', onFramePick)
    apply()

    return () => {
      document.removeEventListener('click', onClick, true)
      window.removeEventListener('message', onFramePick)
      if (scanTimer !== null) window.clearTimeout(scanTimer)
      observer?.disconnect()
      for (const frame of Array.from(frameBindings.keys())) detachFrame(frame)
      clearAllInline()
      for (const frame of Array.from(document.querySelectorAll('iframe'))) {
        const doc = safeFrameDoc(frame)
        doc?.getElementById(FRAME_STYLE_ID)?.remove()
      }
    }
  }, [enabled, specKey])

  return null
}
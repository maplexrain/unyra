/**
 * Render-layer wiring for in-page annotations on web pages — **follows the document page's set**
 * (NodeNote + useConceptActions + Annotation).
 *
 * Four aligned things, each traceable to the document page:
 * 1. Same data shape: one annotation is `Annotation{term, body, kind:'understand'|'note', occurrence?}`;
 *    a "marker" = `kind:'note'` with empty `body` (see NodeNote's runAction), so "mark again" means
 *    "delete that spot", shown in the UI as "unmark".
 * 2. Actions share names and meanings: understand → `generateUnderstandExplanation`
 *    (useConceptActions.understandConcept); annotation → `NoteDialog` (same component, supports
 *    Markdown / edit / delete); marker → toggle back and forth.
 * 3. Same entry shape: the document page pops a menu after selecting text; the web selection lives
 *    in the guest, so the menu is drawn inside the guest page (shared/webMarks watcher: floats above
 *    the selection on select, dismisses on Esc); clicks still come back through the same receipt
 *    channel. Menu items = three built-in actions + "clear formatting" (clear what was marked by
 *    interval intersection).
 * 4. Drawing follows the web's nature: no span inserted into the page DOM; a separate overlay layer
 *    is mounted (see shared/webMarks).
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { WebviewTag } from 'electron'
import { native } from '../../../lib/native'
import { buildPaintScript, buildRevealScript, type WebAnnotSpec, type WebMarkTheme, type WebTextAnchor } from '../../../../shared/webMarks'
import type { Annotation, AnnotationAnchor, Gloss } from '../../../learn/types'
import {
  annotationAnchorKey,
  annotationAnchorOf,
  annotationDomKey,
  followUpCountOfGloss,
  newAnnotationId,
  primaryGlossOf,
  textAnchorsOverlap,
  withGloss,
  withPrimaryGloss,
  withoutGloss,
  glossesOf,
} from '../../../learn/annotationModel'
import AnnotRail from '../AnnotRail'
import { GlossPanel } from '../note/GlossPanel'
import UnderstandChatPanel from '../understand/UnderstandChatPanel'
import ConfirmDialog from '../../ConfirmDialog'
import type { BoundWebNode } from './WebPage'
import { webAnnotProvider } from './webAnnotProvider'
import type { WebTranslateRail } from './webTranslateProgress'
import { currentAnnotationJump, finishAnnotationJump, subscribeAnnotationJump } from '../annotationJump'
import { t } from '../../../i18n'
import { FOLLOW_UP_COUNT_TEXT } from '../../../../shared/understandFollowUp'
import type { GlossOpenMode } from '../../../lib/annotation'
import {
  GLOSS_EMPTY_HINT,
  planSelectionAction,
  type SelectionMenuActionKey,
} from '../selection/selectionActions'

/** Only web cards can hold annotations (the file card's field shape has no such entry, see nodeAutoCache) */
export type WebCardNode = Extract<BoundWebNode, { kind: 'web' }>

export interface WebMarksDeps {
  /** Tab id: switching tabs must re-attach the dom-ready listener (the webview element is swapped too) */
  tabId: string
  webview: () => WebviewTag | null | undefined
  node: () => BoundWebNode | undefined
  /** Write the whole annotation batch back to the node (through GroupBody's onAutoCache shape) */
  patch: (node: WebCardNode, annotations: Annotation[]) => void
  /**
   * When this web tab has no node yet, create one first (same path as right-click "generate node").
   * The marker gate uses this to chain "create node first, then write marker" into one action;
   * returning null = user gave up / creation failed.
   */
  ensureNode?: () => Promise<{ nodeId: string } | null>
  /** Whole-page translation progress and actions in the left toolbar (passed through by WebPage from useWebTranslate) */
  translation?: WebTranslateRail
}

/** Paint the current node's annotations once (runs after load / annotations change / reinjection) */
/**
 * Paint the current node's annotations once (runs after load / annotations change / reinjection).
 *
 * Must try/catch: calling executeJavaScript on `<webview>` **before it is attached to the DOM and
 * dispatches dom-ready** throws **synchronously** ("The WebView must be attached to the DOM..."),
 * not a reject, which `.catch()` cannot catch — that one throws the whole WebPage down (Uncaught
 * Error in React). Paint nothing then; wait for the dom-ready / did-navigate listener to repaint.
 */
/** Read a theme variable; fall back to the light default when unavailable, never let the guest HUD become transparent text */
function cssColor(name: string, fallback: string): string {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
  } catch {
    return fallback
  }
}

/** Theme color may be #rgb / #rrggbb / rgb(...) / rgba(...); normalize to the r,g,b the HUD uses */
function rgbTriplet(raw: string, fallback: string): string {
  const hex = raw.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1]
    return `${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)}`
  }
  const rgb = raw.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i)
  if (rgb) return `${Math.round(Number(rgb[1]))},${Math.round(Number(rgb[2]))},${Math.round(Number(rgb[3]))}`
  return fallback
}

function webMarkTheme(): WebMarkTheme {
  return {
    card: cssColor('--color-card', '#fffdf9'),
    ink: cssColor('--color-ink', '#1f1b17'),
    soft: cssColor('--color-ink-soft', '#6e665b'),
    line: cssColor('--color-line-strong', '#d0c6b1'),
    accent: cssColor('--color-seal', '#a23a24'),
    mark: rgbTriplet(cssColor('--annot-mark', '#ffd040'), '255,208,64'),
    note: rgbTriplet(cssColor('--color-anno-blue', '#4696eb'), '70,150,235'),
    understand: rgbTriplet(cssColor('--annot-understand', '#3cbe78'), '60,190,120'),
  }
}

function webAnchorOf(a: Annotation): WebTextAnchor | undefined {
  const anchor = annotationAnchorOf(a)
  if (anchor.type === 'web') return anchor
  if (anchor.type === 'browse' && anchor.locator?.type === 'web') {
    return {
      type: 'web',
      start: anchor.locator.start,
      end: anchor.locator.end,
      quote: anchor.quote,
    }
  }
  return undefined
}

/** Convert start/end from the web selection receipt into a web anchor; return undefined when there is no valid range */
function anchorFromPayload(term: string, start?: number, end?: number): WebTextAnchor | undefined {
  if (typeof start !== 'number' || typeof end !== 'number') return undefined
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) return undefined
  return { type: 'web', start, end, quote: term }
}

/** Find the one on the current page by anchor; fall back to term + occurrence only for old data without an anchor */
function findAtAnchor(
  list: Annotation[],
  term: string,
  occurrence: number,
  anchor?: AnnotationAnchor,
): Annotation | undefined {
  const usable =
    anchor &&
    (anchor.type === 'web' || anchor.type === 'term' || (anchor.type === 'browse' && anchor.locator?.type === 'web'))
  if (usable) {
    const exact = list.find((a) => textAnchorsOverlap(annotationAnchorOf(a), anchor))
    if (exact) return exact
  }
  // Old data has no anchor: fall back to term + occurrence only on this one compatibility path;
  // new data always goes through the interval intersection above, and never mis-identifies other spots of the same term.
  return list.find((a) => !a.anchor && a.term === term && (a.occurrence ?? 0) === occurrence)
}

export function paintMarks(wv: WebviewTag | null | undefined, annotations: Annotation[] | undefined): void {
  if (!wv || typeof wv.executeJavaScript !== 'function') return
  const specs: WebAnnotSpec[] = (annotations ?? []).map((a) => {
    // The only highlight kind on the page is the "marker": glosses hang on the marker, and the card shows the primary gloss body
    const primary = primaryGlossOf(a)
    const body = primary?.body ?? ''
    const followUps = followUpCountOfGloss(primary)
    const actions: Array<{ id: string; label: string; text?: string }> = []
    if (body.trim()) {
      actions.push({
        id: 'followup',
        label: t('追问'),
        ...(followUps ? { text: t(FOLLOW_UP_COUNT_TEXT, followUps) } : {}),
      })
    }
    actions.push({ id: 'edit', label: t(body.trim() ? '释义' : '写释义') })
    return {
      term: a.term,
      body,
      kind: 'note',
      ...(a.occurrence ? { occurrence: a.occurrence } : {}),
      anchor: webAnchorOf(a),
      // The card button looks this entry back up by id on callback; different positions of the same term never mix together
      id: annotationDomKey(a),
      card: { actions },
    }
  })
  try {
    const run = wv.executeJavaScript(
      buildPaintScript(specs, {
        dark: document.documentElement.classList.contains('dark'),
        theme: webMarkTheme(),
        // Host renders the shared GlossPanel tip on marker hover; guest only relays hover + rect
        externalHover: true,
      }),
    ) as Promise<unknown> | undefined
    if (run && typeof run.catch === 'function') void run.catch(() => {})
  } catch {
    // Not attached yet / already destroyed: hand off to the dom-ready and did-navigate timing points
  }
}

export function useWebMarks(deps: WebMarksDeps): ReactNode {
  const ref = useRef(deps)
  // Do not write the ref during render (oxlint flags it); sync it in the effect instead
  useEffect(() => {
    ref.current = deps
  })

  /** Gloss panel: which marker it opens on, the action it came in with, and tab context (shared by AI gloss / follow-up) */
  const [gloss, setGloss] = useState<{
    id: string
    term: string
    mode: GlossOpenMode
    initialLevel?: 1 | 2 | 3
    at?: { x: number; y: number }
    markerRect?: { left: number; top: number; width: number; height: number }
    hover?: boolean
    pinned?: boolean
  } | null>(null)
  const glossRef = useRef(gloss)
  useEffect(() => {
    glossRef.current = gloss
  })
  const hideTimerRef = useRef<number>(0)
  const clearGlossTimer = useCallback(() => {
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current)
      hideTimerRef.current = 0
    }
  }, [])
  useEffect(() => () => clearGlossTimer(), [clearGlossTimer])
  const scheduleGlossHide = useCallback(
    (id: string) => {
      clearGlossTimer()
      hideTimerRef.current = window.setTimeout(() => {
        setGloss((cur) => (cur && cur.id === id && cur.hover && !cur.pinned ? null : cur))
        hideTimerRef.current = 0
      }, 220)
    },
    [clearGlossTimer],
  )
  /** Follow-up window: it follows one specific gloss */
  const [chat, setChat] = useState<{ id: string; glossId: string; term: string } | null>(null)
  /** When tapping "mark" with no bound node: first ask whether to create a node for this web page */
  const [pendingMark, setPendingMark] = useState<{
    id: string
    term: string
    occurrence: number
    anchor: AnnotationAnchor
    action: SelectionMenuActionKey
  } | null>(null)
  const [creatingNode, setCreatingNode] = useState(false)

  const marksOf = useCallback((): Annotation[] | undefined => {
    const n = ref.current.node()
    return n && n.kind === 'web' ? n.annotations : undefined
  }, [])

  /** Inject the reveal script into the guest; return false when the page is not attached yet, hand off to dom-ready / subscription retry */
  const revealWebAnnotation = useCallback(async (a: Annotation): Promise<boolean> => {
    const wv = ref.current.webview()
    if (!wv || typeof wv.executeJavaScript !== 'function') return false
    try {
      if (typeof wv.getWebContentsId === 'function' && !wv.getWebContentsId()) return false
      const spec: WebAnnotSpec = {
        term: a.term,
        body: a.body,
        kind: a.kind === 'note' ? 'note' : 'understand',
        ...(a.occurrence ? { occurrence: a.occurrence } : {}),
        ...(webAnchorOf(a) ? { anchor: webAnchorOf(a) } : {}),
        id: annotationDomKey(a),
      }
      await wv.executeJavaScript(buildRevealScript(spec))
      return true
    } catch {
      return false
    }
  }, [])

  /** Pending reveal / edit request left after tapping an annotation on the topology graph: consumed only once both tab and webview are ready */
  const tryPendingJump = useCallback((): void => {
    const jump = currentAnnotationJump()
    if (!jump || jump.target !== 'web') return
    const node = ref.current.node()
    if (!node || node.kind !== 'web' || node.id !== jump.nodeId) return
    if (jump.action === 'edit') {
      // The node may just have been attached and annotations not backfilled yet: at least open the panel with the entry carried in the request itself
      const existing =
        node.annotations?.find((a) => annotationDomKey(a) === annotationDomKey(jump.annotation)) ??
        jump.annotation
      setGloss({ id: existing.id ?? annotationDomKey(existing), term: existing.term, mode: 'browse' })
      finishAnnotationJump(jump)
      return
    }
    void revealWebAnnotation(jump.annotation).then((ok) => {
      if (ok) finishAnnotationJump(jump)
    })
  }, [revealWebAnnotation])

  useEffect(() => subscribeAnnotationJump(() => { void tryPendingJump() }), [tryPendingJump])

  // Pushed from the main process: "some menu item was tapped" — only recognize our own guest
  useEffect(() => {
    const off = native().browser.onWebSelection((payload) => {
      const wv = ref.current.webview()
      if (!wv) return
      let wcId = 0
      try {
        wcId = typeof wv.getWebContentsId === 'function' ? wv.getWebContentsId() : 0
      } catch {
        wcId = 0
      }
      if (!wcId || wcId !== payload.wcId) return
      // Plugin items (plugin:<uuid>:<id>) are consumed by the pluginSurface bridge; this must not fall through to
      // the default "annotation" branch, otherwise tapping "add to wordbook" would also pop the annotation editor.
      if (payload.action.startsWith('plugin:')) return
      const node = ref.current.node()
      const p = webAnnotProvider()
      const term = payload.term.trim() || payload.text.trim()
      if (!term) return
      const occurrence = Math.max(0, payload.occurrence)
      const legacyAnchor = anchorFromPayload(term, payload.start, payload.end)
      // New marks use the same canonical browse anchor as document pages; the guest's text-flow
      // offsets are kept in locator so the existing in-page overlay can still paint them.
      const anchor: AnnotationAnchor = legacyAnchor
        ? {
            type: 'browse',
            scope: 'web',
            start: legacyAnchor.start,
            end: legacyAnchor.end,
            quote: term,
            locator: { type: 'web', start: legacyAnchor.start, end: legacyAnchor.end },
          }
        : { type: 'term', term, occurrence }
      const action =
        payload.action === 'understand' || payload.action === 'note' || payload.action === 'mark'
          ? payload.action
          : null
      if (!action) return
      if (!node || node.kind !== 'web') {
        // A marker must land on a node: ask in place first whether to create one; cancelling writes nothing
        setPendingMark({ id: newAnnotationId(), term, occurrence, anchor, action })
        return
      }
      if (!p) return

      const list = node.annotations ?? []
      const existing =
        findAtAnchor(list, term, occurrence, anchor) ??
        (legacyAnchor ? findAtAnchor(list, term, occurrence, legacyAnchor) : undefined)

      // Legacy guest script: "note" used to carry an inline textarea body. Still accept it, but the
      // normal path now goes through the shared action semantics below.
      if (action === 'note' && payload.body?.trim()) {
        p.save(node.id, {
          term,
          body: payload.body.trim(),
          occurrence,
          anchor,
          ...(existing ? { existingId: annotationDomKey(existing) } : {}),
        })
        return
      }

      const plan = planSelectionAction({
        key: action,
        term,
        ...(existing ? { existingId: annotationDomKey(existing) } : {}),
      })
      if (!plan) return
      if (plan.type === 'open') {
        clearGlossTimer()
        setGloss({
          id: plan.id,
          term: existing?.term || term,
          mode: plan.ai ? 'ai' : 'browse',
          ...(plan.level === 2 && !plan.ai ? { initialLevel: 2 } : {}),
          pinned: true,
          ...(action === 'mark'
            ? { at: { x: window.innerWidth - 40, y: window.innerHeight / 3 } }
            : {}),
        })
        return
      }
      const id = newAnnotationId()
      p.save(node.id, {
        id,
        term,
        body: '',
        occurrence,
        anchor,
      })
      if (plan.toast) {
        p.warn(t(plan.toast))
        return
      }
      p.warn(plan.ai ? t('已标记，正在让 AI 写释义') : t('已标记，稍后可在释义面板里写释义'))
      clearGlossTimer()
      setGloss({
        id,
        term,
        mode: plan.ai ? 'ai' : 'browse',
        ...(plan.level === 2 && !plan.ai ? { initialLevel: 2 } : {}),
        pinned: true,
      })
    })
    return off
  }, [])

  // Repaint when annotations change (add / delete / gloss edited); the key only reflects whether "what was painted" changed
  const currentNode = deps.node()
  const annots = currentNode && currentNode.kind === 'web' ? currentNode.annotations : undefined
  const key = (annots ?? [])
    .map((a) => {
      const primary = primaryGlossOf(a)
      return `${annotationDomKey(a)}#${annotationAnchorKey(annotationAnchorOf(a))}#${primary?.body ?? ''}#${followUpCountOfGloss(primary)}`
    })
    .join('|')
  useEffect(() => {
    paintMarks(ref.current.webview(), annots)
    // Deps recognize only the key: the fetch functions in deps are fresh arrows every render; putting them in deps would repaint every render.
    // annots is fully represented by the key (same key = same annotation batch).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  // Page (re)loaded: the old page's overlay is gone with the document; repaint from the node data
  useEffect(() => {
    const wv = deps.webview()
    if (!wv) return
    const onReady = (): void => {
      paintMarks(wv, marksOf())
      void tryPendingJump()
    }
    wv.addEventListener('dom-ready', onReady)
    wv.addEventListener('did-navigate', onReady)
    // Already attached before (switched back to this tab, component re-mounted): dom-ready already passed, repaint once here;
    // getWebContentsId also throws **synchronously** when not attached, wrapped in the same try
    try {
      if (typeof wv.getWebContentsId === 'function' && wv.getWebContentsId()) onReady()
    } catch {
      // Not attached yet: wait for dom-ready
    }
    return () => {
      wv.removeEventListener('dom-ready', onReady)
      wv.removeEventListener('did-navigate', onReady)
    }
  }, [deps.tabId, deps, marksOf, tryPendingJump])

  /** Marker gate for an unbound web page: create the node first, then write the marker; cancel / failure writes nothing */
  const confirmMarkWithNode = async (): Promise<void> => {
    if (!pendingMark || creatingNode) return
    const target = pendingMark
    setCreatingNode(true)
    let nodeId: string | null = null
    try {
      nodeId = (await ref.current.ensureNode?.())?.nodeId ?? null
    } catch {
      nodeId = null
    }
    setCreatingNode(false)
    setPendingMark(null)
    const p = webAnnotProvider()
    if (!nodeId) {
      p?.warn('没有创建节点，标记没有保存')
      return
    }
    p?.save(nodeId, {
      id: target.id,
      term: target.term,
      body: '',
      occurrence: target.occurrence,
      anchor: target.anchor,
    })
    if (target.action === 'mark') {
      p?.warn(t(GLOSS_EMPTY_HINT))
      return
    }
    p?.warn(
      target.action === 'understand'
        ? t('已标记，正在让 AI 写释义')
        : t('已标记，稍后可在释义面板里写释义'),
    )
    clearGlossTimer()
    setGloss({
      id: target.id,
      term: target.term,
      mode: target.action === 'understand' ? 'ai' : 'browse',
      ...(target.action === 'note' ? { initialLevel: 2 } : {}),
      pinned: true,
    })
  }

  /**
   * "Locate" in the annotation rail: inject a script into the guest to scroll to that spot and
   * flash it once (same feel as the document page's revealAnnotation; there it finds the span
   * directly in the body DOM).
   */
  const locateMark = (a: Annotation): void => {
    void revealWebAnnotation(a)
  }

  /** "Gloss" in the annotation rail: open this marker's gloss panel */
  const editMark = (a: Annotation): void => {
    const node = ref.current.node()
    if (!node || node.kind !== 'web') return
    // Use the latest body in the node; fall back to this entry taken from the toolbar when the node is not backfilled yet
    const existing =
      node.annotations?.find((x) => annotationDomKey(x) === annotationDomKey(a)) ?? a
    clearGlossTimer()
    setGloss({
      id: existing.id ?? annotationDomKey(existing),
      term: existing.term,
      mode: 'browse',
      initialLevel: 2,
      pinned: true,
    })
  }

  /** "Delete" in the annotation rail */
  const deleteMark = (a: Annotation): void => {
    const node = ref.current.node()
    if (!node || node.kind !== 'web') return
    webAnnotProvider()?.remove(node.id, annotationDomKey(a))
  }

  /** Open the follow-up window: tab context uses the page title + current URL; look up that marker's primary gloss by id */
  const openUnderstandChat = (id: string): void => {
    const node = ref.current.node()
    if (!node || node.kind !== 'web') return
    const a = node.annotations?.find((x) => annotationDomKey(x) === id)
    if (!a) return
    const primary = primaryGlossOf(a)
    if (!primary) {
      clearGlossTimer()
      setGloss({ id: annotationDomKey(a), term: a.term, mode: 'browse', initialLevel: 2, pinned: true })
      return
    }
    setGloss(null)
    setChat({ id: annotationDomKey(a), glossId: primary.id, term: a.term })
  }

  /** Panel write-back: gloss add/delete/edit all land on the node through the page-registered update */
  const updateAnno = (next: Annotation): void => {
    const node = ref.current.node()
    if (!node || node.kind !== 'web') return
    webAnnotProvider()?.update(node.id, next)
  }

  /** Follow-up window write-back: change only this gloss; other occurrences of the same term stay untouched */
  const persistUnderstand = (id: string, glossId: string, patch: Partial<Gloss>): void => {
    const node = ref.current.node()
    if (!node || node.kind !== 'web') return
    const a = node.annotations?.find((x) => annotationDomKey(x) === id)
    if (!a) return
    const list = glossesOf(a)
    const at = list.findIndex((g) => g.id === glossId)
    if (at < 0) return
    updateAnno(withGloss(a, { ...list[at]!, ...patch }))
  }

  /**
   * "Edit" on the in-page annotation card: the button lives in the guest HUD and can only come back
   * through preload; recognize our own tab by wcId, then look up that annotation by markId
   * (now a stable id).
   */
  useEffect(() => {
    return native().browser.onMarkAction((p) => {
      if (p.owner !== 'builtin') return
      if (p.actionId !== 'edit' && p.actionId !== 'followup') return
      const wv = ref.current.webview()
      if (!wv || typeof wv.getWebContentsId !== 'function') return
      let wcId = 0
      try {
        wcId = wv.getWebContentsId()
      } catch {
        return
      }
      if (!wcId || p.wcId !== wcId) return
      const node = ref.current.node()
      if (!node || node.kind !== 'web') return
      const a = node.annotations?.find(
        (x) =>
          annotationDomKey(x) === p.markId ||
          // Cards already drawn on the old pages still carry term#occurrence; kept only as a compatibility entry
          `${x.term}#${x.occurrence ?? 0}` === p.markId,
      )
      if (!a) return
      if (p.actionId === 'followup') {
        openUnderstandChat(annotationDomKey(a))
        return
      }
      clearGlossTimer()
      setGloss({ id: annotationDomKey(a), term: a.term, mode: 'browse', initialLevel: 2, pinned: true })
    })
  }, [clearGlossTimer])

  /** Host-rendered GlossPanel hover relay: guest reports marker id + viewport rect; host adds the webview offset */
  useEffect(() => {
    const findAnno = (markId: string): Annotation | undefined => {
      const node = ref.current.node()
      if (!node || node.kind !== 'web') return undefined
      return node.annotations?.find(
        (x) => annotationDomKey(x) === markId || `${x.term}#${x.occurrence ?? 0}` === markId,
      )
    }
    const wcIdOf = (): number => {
      const wv = ref.current.webview()
      if (!wv || typeof wv.getWebContentsId !== 'function') return 0
      try {
        return wv.getWebContentsId()
      } catch {
        return 0
      }
    }
    const offHover = native().browser.onMarkHover((p) => {
      if (p.owner !== 'builtin') return
      const wcId = wcIdOf()
      if (!wcId || p.wcId !== wcId) return
      const a = findAnno(p.markId)
      if (!a) return
      const id = annotationDomKey(a)
      const wv = ref.current.webview() as unknown as { getBoundingClientRect?: () => DOMRect }
      const fr = typeof wv?.getBoundingClientRect === 'function' ? wv.getBoundingClientRect() : null
      const left = (fr?.left ?? 0) + p.rect.left
      const top = (fr?.top ?? 0) + p.rect.top
      const width = p.rect.width
      const height = p.rect.height
      setGloss((prev) => {
        if (prev?.pinned) return prev
        const old = prev?.markerRect
        if (
          prev &&
          prev.id === id &&
          prev.hover &&
          old &&
          Math.abs(old.left - left) < 0.5 &&
          Math.abs(old.top - top) < 0.5 &&
          Math.abs(old.width - width) < 0.5 &&
          Math.abs(old.height - height) < 0.5
        ) {
          return prev
        }
        return {
          id,
          term: a.term,
          mode: 'browse',
          markerRect: { left, top, width, height },
          hover: true,
          pinned: false,
        }
      })
    })
    const offLeave = native().browser.onMarkLeave((p) => {
      if (p.owner !== 'builtin') return
      const wcId = wcIdOf()
      if (!wcId || p.wcId !== wcId) return
      const cur = glossRef.current
      if (!cur || !cur.hover || cur.pinned) return
      if (cur.id !== p.markId) return
      scheduleGlossHide(cur.id)
    })
    return () => {
      offHover()
      offLeave()
    }
  }, [scheduleGlossHide])

  const glossTarget = gloss ? (annots ?? []).find((a) => annotationDomKey(a) === gloss.id) : undefined
  const chatAnno = chat ? (annots ?? []).find((a) => annotationDomKey(a) === chat.id) : undefined
  const chatGloss = chatAnno ? glossesOf(chatAnno).find((g) => g.id === chat?.glossId) : undefined

  return (
    <>
      {pendingMark && (
        <ConfirmDialog
          title={t('这张网页还没有节点')}
          message={t(
            '标记和注解要存在网页节点上。是否为当前网页创建节点？\n创建后会把这枚页签接到新节点上，标记随即可用。',
          )}
          confirmLabel={creatingNode ? t('正在创建…') : t('创建节点并标记')}
          onConfirm={() => {
            if (!creatingNode) void confirmMarkWithNode()
          }}
          onCancel={() => {
            if (creatingNode) return
            setPendingMark(null)
            webAnnotProvider()?.warn('没有创建节点，标记没有保存')
          }}
        />
      )}
      {/* Left toolbar + annotation rail: all annotations on this page are managed here (locate / edit / delete) */}
      <AnnotRail
        annotations={annots ?? []}
        onLocate={locateMark}
        onEdit={editMark}
        onDelete={deleteMark}
        translation={deps.translation}
      />
      {glossTarget && gloss && (
        <GlossPanel
          term={gloss.term}
          glosses={glossesOf(glossTarget)}
          {...(glossTarget.primaryGlossId ? { primaryGlossId: glossTarget.primaryGlossId } : {})}
          global={glossTarget.global === true}
          globalSupported={false}
          mode={gloss.mode}
          {...(gloss.initialLevel ? { initialLevel: gloss.initialLevel } : {})}
          {...(gloss.markerRect ? { markerRect: gloss.markerRect } : {})}
          {...(gloss.at ? { anchor: gloss.at } : {})}
          tab={{
            kind: 'web',
            title: currentNode?.title ?? '',
            detail: currentNode && currentNode.kind === 'web' ? currentNode.data.url : '',
          }}
          onMouseEnter={clearGlossTimer}
          onMouseLeave={() => {
            if (gloss.hover && !gloss.pinned) scheduleGlossHide(gloss.id)
          }}
          onInteract={() => {
            clearGlossTimer()
            setGloss((cur) => (cur ? { ...cur, pinned: true, hover: false } : cur))
          }}
          onSaveGloss={(next) => {
            let updated = withGloss(glossTarget, next)
            if (glossTarget.global !== true) updated = withPrimaryGloss(updated, next.id)
            updateAnno(updated)
          }}
          onDeleteGloss={(glossId) => updateAnno(withoutGloss(glossTarget, glossId))}
          onSetPrimary={(glossId) => updateAnno(withPrimaryGloss(glossTarget, glossId))}
          onToggleGlobal={(next) => {
            const updated: Annotation = { ...glossTarget }
            if (next) updated.global = true
            else delete updated.global
            updateAnno(updated)
          }}
          onUnmark={() => {
            const node = ref.current.node()
            clearGlossTimer()
            setGloss(null)
            if (!node || node.kind !== 'web') return
            webAnnotProvider()?.remove(node.id, annotationDomKey(glossTarget))
          }}
          onFollowUp={(g) => {
            clearGlossTimer()
            setChat({ id: annotationDomKey(glossTarget), glossId: g.id, term: gloss.term })
            setGloss(null)
          }}
          onClose={() => {
            clearGlossTimer()
            setGloss(null)
          }}
        />
      )}
      {chatGloss && chat && (
        <UnderstandChatPanel
          key={`${chat.id}:${chat.glossId}`}
          term={chat.term}
          tabLabel={`${currentNode?.title ?? ''} · 网页`}
          request={{
            term: chat.term,
            tab: {
              kind: 'web',
              title: currentNode?.title ?? '',
              detail: currentNode && currentNode.kind === 'web' ? currentNode.data.url : '',
            },
          }}
          explanation={chatGloss.body}
          {...(chatGloss.thread ? { initialThread: chatGloss.thread } : {})}
          onPersist={(patch) => persistUnderstand(chat.id, chat.glossId, patch)}
          onClose={() => setChat(null)}
        />
      )}
    </>
  )
}


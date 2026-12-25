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
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { WebviewTag } from 'electron'
import { native } from '../../../lib/native'
import { buildPaintScript, buildRevealScript, type WebAnnotSpec, type WebMarkTheme, type WebTextAnchor } from '../../../../shared/webMarks'
import type { Annotation, AnnotationAnchor } from '../../../learn/types'
import {
  annotationAnchorKey,
  annotationAnchorOf,
  annotationDomKey,
  followUpCountOfGloss,
  primaryGlossOf,
} from '../../../learn/annotationModel'
import type { UnderstandTabContext } from '../../../learn/ai/understand'
import AnnotRail from '../AnnotRail'
import ConfirmDialog from '../../ConfirmDialog'
import type { BoundWebNode } from './WebPage'
import { webAnnotProvider } from './webAnnotProvider'
import type { WebTranslateRail } from './webTranslateProgress'
import { currentAnnotationJump, finishAnnotationJump, subscribeAnnotationJump } from '../annotationJump'
import { t } from '../../../i18n'
import { FOLLOW_UP_COUNT_TEXT } from '../../../../shared/understandFollowUp'
import {
  GLOSS_EMPTY_HINT,
  type SelectionMenuActionKey,
} from '../selection/selectionActions'
import { useGuestBrowseSurface, type GuestBrowseRect } from '../browse/useGuestBrowseSurface'
import type { SurfaceAnnotationStore } from '../surface/useSurfaceSelection'
import type { SelectionMenuItem } from '../selection/SelectionMenuCard'
import { pluginSelectionMenuEntries, usePluginSurface } from '../../../lib/pluginSurface'
import type { HighlightColorKey } from '../../../../shared/annotationHighlights'
import { annotationHighlightOf, styleForHighlight } from '../../../learn/annotationHighlight'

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
        label: t('Follow up'),
        ...(followUps ? { text: t(FOLLOW_UP_COUNT_TEXT, followUps) } : {}),
      })
    }
    actions.push({ id: 'edit', label: t(body.trim() ? 'Explanation' : 'Write explanation') })
    const highlight = annotationHighlightOf(a)
    return {
      term: a.term,
      body,
      kind: 'note',
      ...(a.occurrence ? { occurrence: a.occurrence } : {}),
      anchor: webAnchorOf(a),
      ...(highlight !== 'theme' ? { highlight } : {}),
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

  const currentNode = deps.node()
  const annots = currentNode && currentNode.kind === 'web' ? currentNode.annotations : undefined

  /** Unbound web page gate: hold the would-be marker until the user confirms node creation */
  const [pendingMark, setPendingMark] = useState<{
    id: string
    term: string
    occurrence: number
    anchor: AnnotationAnchor
    action: SelectionMenuActionKey
    rect?: GuestBrowseRect
    highlight?: HighlightColorKey
  } | null>(null)
  const [creatingNode, setCreatingNode] = useState(false)

  // Subscribe to plugin selection menu contributions so the host menu updates as plugins load/unload
  usePluginSurface()

  const tabContext = useCallback((_term: string, _occurrence?: number): UnderstandTabContext => {
    const n = ref.current.node()
    return {
      kind: 'web',
      title: n?.title ?? '',
      detail: n && n.kind === 'web' ? n.data.url : '',
    }
  }, [])

  const store = useMemo<SurfaceAnnotationStore>(
    () => ({
      annotations: annots ?? [],
      save: (input) => {
        const node = ref.current.node()
        const p = webAnnotProvider()
        if (!node || node.kind !== 'web' || !p) return
        p.save(node.id, {
          term: input.term,
          body: input.body,
          occurrence: input.occurrence,
          anchor: input.anchor,
          ...(input.style ? { style: input.style } : {}),
          ...(input.id ? { id: input.id } : {}),
          ...(input.existingId ? { existingId: input.existingId } : {}),
        })
      },
      update: (annotation) => {
        const node = ref.current.node()
        if (node && node.kind === 'web') webAnnotProvider()?.update(node.id, annotation)
      },
      remove: (id) => {
        const node = ref.current.node()
        if (node && node.kind === 'web') webAnnotProvider()?.remove(node.id, id)
      },
    }),
    [annots],
  )

  const saveMark = useCallback(
    (input: {
      id: string
      term: string
      occurrence: number
      anchor: AnnotationAnchor
      action: SelectionMenuActionKey
      rect: GuestBrowseRect
      highlight?: HighlightColorKey
    }): boolean => {
      const node = ref.current.node()
      const p = webAnnotProvider()
      if (!node || node.kind !== 'web') {
        // A marker must land on a node: ask in place first whether to create one; cancelling writes nothing
        setPendingMark({
          id: input.id,
          term: input.term,
          occurrence: input.occurrence,
          anchor: input.anchor,
          action: input.action,
          rect: input.rect,
          ...(input.highlight !== undefined ? { highlight: input.highlight } : {}),
        })
        return false
      }
      if (!p) return false
      const style = styleForHighlight(input.highlight ?? 'theme')
      p.save(node.id, {
        id: input.id,
        term: input.term,
        body: '',
        occurrence: input.occurrence,
        anchor: input.anchor,
        ...(style ? { style } : {}),
      })
      return true
    },
    [],
  )

  /** Tell the guest whether the host selection menu is open, so its 1..n hotkeys only intercept while open */
  const setGuestMenuActive = useCallback((active: boolean) => {
    const wv = ref.current.webview()
    if (!wv || typeof wv.executeJavaScript !== 'function') return
    try {
      if (typeof wv.getWebContentsId === 'function' && !wv.getWebContentsId()) return
      const run = wv.executeJavaScript(
        '(() => { try { if (window.__unyraSetBrowseMenuActive) window.__unyraSetBrowseMenuActive(' +
          (active ? 'true' : 'false') +
          '); } catch (e) {} })()',
      ) as Promise<unknown> | undefined
      if (run && typeof run.catch === 'function') void run.catch(() => {})
    } catch {
      // Webview not attached yet / navigated: the next dom-ready watcher starts closed
    }
  }, [])

  const buildExtraItems = (selection: { text: string; term: string; occurrence: number }): SelectionMenuItem[] => {
    const shortConcept = selection.text.length <= 40 && !/[\n。！？；]/.test(selection.text)
    return pluginSelectionMenuEntries()
      .filter((entry) => !entry.shortOnly || shortConcept)
      .map((entry) => ({
        key: entry.action,
        label: entry.label,
        ...(entry.icon
          ? { icon: <span className="inline-flex [&_svg]:h-[13px] [&_svg]:w-[13px]" dangerouslySetInnerHTML={{ __html: entry.icon }} /> }
          : { icon: null }),
        onClick: () =>
          entry.onPick({ text: selection.text, term: selection.term, occurrence: selection.occurrence }),
      }))
  }

  const surface = useGuestBrowseSurface({
    scope: 'web',
    webLocator: true,
    annotations: annots ?? [],
    store,
    tabContext,
    chatLabel: (tab) => `${tab.title} · ${t('Web page')}`,
    saveMark,
    onToast: (msg) => webAnnotProvider()?.warn(msg),
    onMenuActiveChange: setGuestMenuActive,
    extraItems: buildExtraItems,
  })
  const { handleSelection, handleGuestAction, handleMarkHover, handleMarkLeave, dismissTip, openTip, openChatForMark, overlay, tipPanel, chatPanel } = surface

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
      openTip(existing.id ?? annotationDomKey(existing), { mode: 'browse' })
      finishAnnotationJump(jump)
      return
    }
    void revealWebAnnotation(jump.annotation).then((ok) => {
      if (ok) finishAnnotationJump(jump)
    })
  }, [revealWebAnnotation, openTip])

  useEffect(() => subscribeAnnotationJump(() => { void tryPendingJump() }), [tryPendingJump])

  /** Browse-layer selection snapshots relayed from the guest: host renders the same menu as every other tab */
  useEffect(() => {
    return native().browser.onBrowseSelection((p) => {
      const wv = ref.current.webview()
      if (!wv) return
      let wcId = 0
      try {
        wcId = typeof wv.getWebContentsId === 'function' ? wv.getWebContentsId() : 0
      } catch {
        wcId = 0
      }
      if (!wcId || wcId !== p.wcId) return
      if (!p.selection) {
        handleSelection(null)
        return
      }
      const rect = p.selection.rect
      const el = wv as unknown as { getBoundingClientRect?: () => DOMRect }
      const fr = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null
      handleSelection({
        ...p.selection,
        rect: {
          left: (fr?.left ?? 0) + rect.left,
          top: (fr?.top ?? 0) + rect.top,
          width: rect.width,
          height: rect.height,
        },
      })
    })
  }, [handleSelection])

  /** Guest blank click (outside marks): dismiss the host-rendered GlossPanel tip */
  useEffect(() => {
    return native().browser.onBrowseDismiss((p) => {
      const wv = ref.current.webview()
      if (!wv || typeof wv.getWebContentsId !== 'function') return
      let wcId = 0
      try {
        wcId = wv.getWebContentsId()
      } catch {
        return
      }
      if (!wcId || wcId !== p.wcId) return
      dismissTip()
    })
  }, [dismissTip])

  /** Guest numeric hotkey receipt (focus stayed inside the webview): same action semantics as a host menu click */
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
      // Plugin items are consumed by the pluginSurface bridge; built-ins run through the host browse layer
      if (payload.action.startsWith('plugin:')) return
      handleGuestAction(payload.action)
    })
    return off
  }, [handleGuestAction])

  // Repaint when annotations change (add / delete / gloss edited); the key only reflects whether "what was painted" changed
  const key = (annots ?? [])
    .map((a) => {
      const primary = primaryGlossOf(a)
      return `${annotationDomKey(a)}#${annotationAnchorKey(annotationAnchorOf(a))}#${primary?.body ?? ''}#${followUpCountOfGloss(primary)}#${annotationHighlightOf(a)}`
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
      p?.warn(t('No node was created; the mark was not saved'))
      return
    }
    const style = styleForHighlight(target.highlight ?? 'theme')
    p?.save(nodeId, {
      id: target.id,
      term: target.term,
      body: '',
      occurrence: target.occurrence,
      anchor: target.anchor,
      ...(style ? { style } : {}),
    })
    if (target.highlight !== undefined) {
      p?.warn(t('Highlighted'))
      return
    }
    if (target.action === 'mark') {
      p?.warn(t(GLOSS_EMPTY_HINT))
      return
    }
    p?.warn(
      target.action === 'understand'
        ? t('Marked; AI is writing an explanation')
        : t('Marked; add an explanation later in the glossary panel'),
    )
    openTip(target.id, {
      mode: target.action === 'understand' ? 'ai' : 'browse',
      ...(target.action === 'note' ? { initialLevel: 2 } : {}),
      ...(target.rect ? { markerRect: target.rect } : {}),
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
    openTip(existing.id ?? annotationDomKey(existing), { mode: 'browse', initialLevel: 2 })
  }

  /** "Delete" in the annotation rail */
  const deleteMark = (a: Annotation): void => {
    const node = ref.current.node()
    if (!node || node.kind !== 'web') return
    webAnnotProvider()?.remove(node.id, annotationDomKey(a))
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
      if (p.actionId === 'followup') {
        openChatForMark(p.markId)
        return
      }
      openTip(p.markId, { mode: 'browse', initialLevel: 2 })
    })
  }, [openChatForMark, openTip])

  /** Host-rendered GlossPanel hover relay: guest reports marker id + viewport rect; host adds the webview offset */
  useEffect(() => {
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
      const wv = ref.current.webview() as unknown as { getBoundingClientRect?: () => DOMRect }
      const fr = typeof wv?.getBoundingClientRect === 'function' ? wv.getBoundingClientRect() : null
      handleMarkHover(p.markId, {
        left: (fr?.left ?? 0) + p.rect.left,
        top: (fr?.top ?? 0) + p.rect.top,
        width: p.rect.width,
        height: p.rect.height,
      })
    })
    const offLeave = native().browser.onMarkLeave((p) => {
      if (p.owner !== 'builtin') return
      const wcId = wcIdOf()
      if (!wcId || p.wcId !== wcId) return
      handleMarkLeave(p.markId)
    })
    return () => {
      offHover()
      offLeave()
    }
  }, [handleMarkHover, handleMarkLeave])

  return (
    <>
      {pendingMark && (
        <ConfirmDialog
          title={t('This web page has no node yet')}
          message={t(
            'Marks and annotations are stored on a web node. Create a node for this page?\nThis tab will be linked to the new node and marks become available immediately.',
          )}
          confirmLabel={creatingNode ? t('Creating…') : t('Create node and mark')}
          onConfirm={() => {
            if (!creatingNode) void confirmMarkWithNode()
          }}
          onCancel={() => {
            if (creatingNode) return
            setPendingMark(null)
            webAnnotProvider()?.warn(t('No node was created; the mark was not saved'))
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
      {overlay}
      {tipPanel}
      {chatPanel}
    </>
  )
}
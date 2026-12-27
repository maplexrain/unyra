import { memo, useCallback, useEffect, useMemo, useRef, type CSSProperties } from 'react'
import type { Annotation, AnnotationAnchor, AnnotationPatch, AnnotationStyle, DocKind, DocNotepadItem, GoalKnowledgeItem, KnowledgeNode } from '../../learn/types'
import type { UnderstandTabContext } from '../../learn/ai/understand'
import { annotationDomKey } from '../../learn/annotationModel'
import { formatLocalDateTime } from '../../learn/agentSchedule/store'
import type { NoteFormat } from '../../learn/noteFormat'
import { renderTypst } from '../../lib/typst/render'
import { sanitizeHtml } from '../../lib/sanitize'
import type { LocalImageResolver } from '../../lib/docImages'
import { renderNote } from '../../lib/markdown'
import { maskChipTokens, restoreChipTokens } from '../../lib/chipSyntax'
import type { OutlineHandle } from '../../lib/outline'
import { DocBody } from './note/DocBody'
import { DocZoomHud } from './DocZoomHud'
import type { NotepadPatch } from './note/DocNotepad'
import { DocContextMenu } from './note/docContextMenu'
import { useDocContextMenu, type SourceSpan } from './note/useDocContextMenu'
import { useDocOutline, useDocScrollMemory, useDocZoom } from './note/useDocView'
import { useQuoteHighlight } from './note/useQuoteHighlight'
import { useMemoryMode } from './note/useMemoryMode'
import { memoryDocKey } from '../../lib/memoryMode'
import { useSurfaceSelection, type SurfaceAnnotationStore } from './surface/useSurfaceSelection'
import { excerptAround } from '../../lib/contentSurface'
import { t, useLocale } from '../../i18n'
import { revealAnnotation, revealAnnotationById } from '../../lib/annotation/locate'
import { setAnnotHost, type AnnotHost } from './annotStatsHost'
import { finishAnnotationJump, subscribeAnnotationJump } from './annotationJump'

/**
 * The document currently being viewed: type + body (a note carries its name too).
 *
 * The body is computed by the **upper layer** and passed in, not fetched from the node here:
 * one node can hold several notes, and "which one is being viewed now" is known only to the
 * tab (see LearnTab in learn/types); this component degrades to "render the Markdown handed to
 * me", so it can serve both teaching docs and any single note.
 */
export interface DocSource {
  kind: DocKind
  /** Note name; absent on teaching docs */
  note?: string
  /** Note format (markdown by default when unspecified) */
  format?: NoteFormat
  content: string
}

/** Nodes with no annotations share one empty array: each `?? []` builds a fresh identity, turning annotHost into a new object every round */
const EMPTY_ANNOTATIONS: Annotation[] = []

interface Props {
  node: KnowledgeNode
  /** Which document is being viewed */
  doc: DocSource
  /** This document is still waiting on the Agent to write it: when empty the document area shows a waiting animation instead of a blank page */
  pending?: boolean
  /** Whether the Agent is currently running */
  agentRunning?: boolean
  /** Trigger teaching-doc generation. Carries a node arg, so the upper layer can hand down a stable-identity callback (see LearnWorkspace) */
  onGenerateDoc?: (node: KnowledgeNode) => void
  /** Manually write the teaching doc (enter source editing or fill in the initial title) */
  onManualWrite?: () => void
  /** Write back gloss / follow-up records (used by both the gloss panel and the follow-up window) */
  onUpdateAnnotation?: (id: string, patch: AnnotationPatch) => void
  /** Save a hand-written annotation (Markdown + style); a present existingId means editing this one */
  onSaveAnnotation?: (
    term: string,
    body: string,
    style?: AnnotationStyle,
    occurrence?: number,
    anchor?: AnnotationAnchor,
    existingId?: string,
  ) => void
  /** Delete one annotation; id is the stable identity, no longer batch-delete by term */
  onDeleteAnnotation?: (id: string) => void
  /**
   * A body passage was edited in place (context menu "paste"): the upper layer records it in
   * the draft stage (see learn/drafts). Preview is read-only by nature; this is the only path
   * that writes the body — the user pressed paste themselves, not a silent edit.
   */
  onEditContent?: (next: string) => void
  /**
   * "Reveal source": hands the selection's position in the source to the upper layer, which
   * switches to source view (view switching is a per-tab choice, see LearnWorkspace's
   * setTabView; the selection is forwarded by lib/docReveal).
   */
  onRevealSource?: (loc: SourceSpan) => void
  /** Say a line (term no longer in the body, etc.): routed to the global toast by the upper layer */
  onWarn?: (message: string) => void
  /** Tap the concept index below the body: reuse the body learn-link's jump/create entry */
  onLearnConcept?: (term: string, hint?: string, at?: string) => void
  /** Normalized key set of nodes already existing in the current goal: used to tell "created / not created" learn links apart */
  knownConceptKeys?: Set<string>
  /**
   * In-place image resolver (see lib/docImages): images beside this document's directory
   * (relative-path references) show through it. Injected by the upper layer per "this document's
   * own directory" — the multiple resident body copies each belong to their own document and
   * cannot share one "current directory".
   */
  resolveLocalImage?: LocalImageResolver
  /**
   * Whether this body copy is currently in view (after tab residency, non-current tabs still
   * hang there, just not shown).
   *
   * It affects only two things: the outline-column width measurement, and active-reading
   * collection. Both fear "hidden" — when hidden, clientWidth is 0 (would misjudge the outline
   * column as not fitting), and reading collection should not time an invisible document.
   * Everything else stays as-is: DOM kept, scroll position kept, annotations kept; that is
   * what residency is for.
   */
  active?: boolean
  /** Annotation-statistics scoping key (tab id): the DocFloat in one cell counts only this tab's annotations */
  annotScope?: string
  /**
   * Whether the document column holds the middle main slot (false when the tutor column takes
   * the main slot).
   *
   * While not in the main slot, some things are skipped (such as the outline-column width
   * measurement); this layer can read real geometry. Default true: callers without this concept
   * are unchanged.
   */
  /**
   * Outline handle slot (see OutlineHandle in lib/outline): this component fits the computed
   * outline, the current section read to, and jump capability into it; the floating group's
   * "title outline" button in the document area's top-right pops the overlay from it (see
   * DocFloat). The outline changes constantly with scrolling; holding it in a ref slot avoids
   * re-rendering the workspace for it.
   */
  outlineSlot?: { current: OutlineHandle | null }
  /** Where it was read to last time (px): restored once on **first display**, see lib/docScroll */
  scrollTop?: number
  /** Report where scroll reached (upper layer throttles the disk write; without it the next open starts from the top again) */
  onScrollTop?: (top: number) => void
  onUpdateNotepads?: (notepads: DocNotepadItem[]) => void
  goalKnowledge?: GoalKnowledgeItem[]
}

/**
 * The tab-context excerpt needed for "understood" (±450 chars) is now provided uniformly by the
 * content-rendering display layer (see excerptAround in lib/contentSurface/doc): node docs and
 * local file browsing share one definition.
 */

/**
 * Node document area: one-way read-only Markdown rendering. The document-switching label lives
 * in the DocBar above; swapping documents remounts this component by the upper layer changing
 * its key (see NodeNote key in LearnWorkspace), so overlays opened "from one document's
 * selection" — the selection menu, annotation windows — do not leak across documents.
 *
 * A node's teaching doc and each note are peers: each has its own persisted file, each is
 * rewritten separately, and documents link to each other with unyra:nodes links. This component
 * does not tell them apart — it renders the copy handed down.
 *
 * Source is rendered to static HTML by the parsing libraries (marked + KaTeX + DOMPurify), so
 * there is no "click back to source" and no editing entry at all. Text selection is still
 * supported: understood (one-off lightweight gloss), annotation (hand-written note), mark
 * (highlight).
 */
export default memo(function NodeNote({
  node,
  doc,
  pending = false,
  agentRunning = false,
  onGenerateDoc,
  onManualWrite,
  onSaveAnnotation,
  onDeleteAnnotation,
  onUpdateAnnotation,
  onEditContent,
  onRevealSource,
  onWarn,
  onLearnConcept,
  goalKnowledge = [],
  knownConceptKeys,
  resolveLocalImage,
  active = true,
  /** Annotation-statistics scoping key (tab id): aligned with the same cell's DocFloat scope */
  annotScope,
  scrollTop,
  onScrollTop,
  outlineSlot,
  onUpdateNotepads,
}: Props) {
  const locale = useLocale()
  const rootRef = useRef<HTMLDivElement | null>(null)
  /** Body scroll container: title reveal scrolls this, not the whole document area */
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  /**
   * Annotation statistics: the entry lives on the document page's existing left toolbar
   * (DocFloat); data and "reveal / edit / delete" live here — only this component has the body
   * bodyRef and delete callback. Registration goes through annotStatsHost. Withdrawn on unmount
   * or node swap, so a tip does not hang onto another document.
   */
  const editAnnotationRef = useRef<(a: Annotation) => void>(() => {})
  /**
   * Callbacks go through refs only: the parent rebuilds these closures every render; putting
   * them in useMemo deps would make annotHost a new object every round, the effect would
   * re-register the host after every render, and DocFloat's useSyncExternalStore would
   * re-render in lockstep — exactly the source of that Maximum update depth.
   */
  const onWarnRef = useRef(onWarn)
  onWarnRef.current = onWarn
  const onDeleteAnnotationRef = useRef(onDeleteAnnotation)
  onDeleteAnnotationRef.current = onDeleteAnnotation
  /** Nodes with no annotations use one shared empty array: a new `?? []` array each round would turn the host into a new object too */
  const annotations = node.annotations ?? EMPTY_ANNOTATIONS
  const annotHost = useMemo<AnnotHost>(
    () => ({
      annotations,
      onLocate: (a: Annotation) => {
        if (!revealAnnotationById(bodyRef.current, annotationDomKey(a)))
          onWarnRef.current?.(t('That spot is no longer in the document'))
      },
      onEdit: (a: Annotation) => editAnnotationRef.current(a),
      onDelete: (a: Annotation) => onDeleteAnnotationRef.current?.(annotationDomKey(a)),
    }),
    [annotations],
  )
  /*
   * On annotation swap, only overwrite — do not write undefined first: when deps change,
   * cleanup runs first, and DocFloat would receive two notifications in one commit (disappear
   * then reappear). undefined is written once, only when this component unmounts (or its tab
   * slot changes).
   */
  useEffect(() => {
    setAnnotHost(annotScope, annotHost)
  }, [annotHost, annotScope])
  useEffect(() => () => setAnnotHost(annotScope, undefined), [annotScope])
  /** Body of the current document (given by the upper layer: see the DocSource note) */
  const content = doc.content
  const html = useMemo(() => {
    if (doc.format === 'typst') {
      return renderTypst(content)
    }
    if (doc.format === 'text') {
      const escaped = content
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
      return `<pre class="whitespace-pre-wrap font-sans text-ink leading-relaxed text-[13px]">${escaped}</pre>`
    }
    if (doc.format === 'html') {
      return sanitizeHtml(content)
    }
    const { masked, tokens } = maskChipTokens(content)
    return restoreChipTokens(renderNote(masked), tokens)
  }, [content, doc.format])

  const notepads = useMemo(() => node.notepads ?? [], [node.notepads])

  const handleInsertNotepad = useCallback(
    (blockIndex: number) => {
      const newItem: DocNotepadItem = {
        id: 'np_' + Math.random().toString(36).slice(2, 10),
        content: '',
        blockIndex,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }
      onUpdateNotepads?.([...notepads, newItem])
    },
    [notepads, onUpdateNotepads],
  )

  const handleUpdateNotepad = useCallback(
    (id: string, text: string) => {
      const next = notepads.map((item) =>
        item.id === id ? { ...item, content: text, updatedAt: Date.now() } : item,
      )
      onUpdateNotepads?.(next)
    },
    [notepads, onUpdateNotepads],
  )

  const handleDeleteNotepad = useCallback(
    (id: string) => {
      const next = notepads.filter((item) => item.id !== id)
      onUpdateNotepads?.(next)
    },
    [notepads, onUpdateNotepads],
  )

  const handleMoveNotepad = useCallback(
    (id: string, targetBlockIndex: number) => {
      const next = notepads.map((item) =>
        item.id === id ? { ...item, blockIndex: targetBlockIndex, updatedAt: Date.now() } : item,
      )
      onUpdateNotepads?.(next)
    },
    [notepads, onUpdateNotepads],
  )

  // Shape / floating side / width (see NotepadPatch in note/DocNotepad)
  const handlePatchNotepad = useCallback(
    (id: string, patch: NotepadPatch) => {
      const next = notepads.map((item) =>
        item.id === id ? { ...item, ...patch, updatedAt: Date.now() } : item,
      )
      onUpdateNotepads?.(next)
    },
    [notepads, onUpdateNotepads],
  )

  /*
   * Context menu (copy / paste / reveal source): wiring and the three actions' landing see
   * note/useDocContextMenu. "Paste" needs the new body composed; it is composed here before
   * being handed to the upper layer — the upper layer only records it in the draft stage
   * (onEditContent). Reveal source, in turn, hands the view switch to the upper layer (a
   * per-tab choice; this component does not know tabs).
   */
  const {
    menu: ctxMenu,
    menuRef: ctxMenuRef,
    mounted: ctxMenuMounted,
    closing: ctxMenuClosing,
    close: ctxMenuClose,
    runCopy: ctxCopy,
    runPaste: ctxPaste,
    runReveal: ctxReveal,
  } = useDocContextMenu({
    bodyRef,
    content,
    onInsert: (text, loc) => onEditContent?.(content.slice(0, loc.start) + text + content.slice(loc.end)),
    onRevealSource,
    onError: onWarn,
    onCopied: () => onWarn?.(t('Copied as Markdown')),
    onInsertNotepad: doc.kind === 'teaching' && onUpdateNotepads ? handleInsertNotepad : undefined,
  })

  /*
   * Document view: body outline and current section, Ctrl + wheel font size, and reading
   * progress. Each of the three goes to its own hook (see note/useDocView); this only wires
   * them up.
   */
  const { outline, activeIndex, jumpTo } = useDocOutline({ bodyRef, scrollRef, html })
  const { docScale, zoomPct, zoomHud } = useDocZoom({ rootRef, bodyRef, scrollRef })
  useDocScrollMemory({ scrollRef, scrollTop, onScrollTop, active, nodeId: node.id, docKind: doc.kind, docNote: doc.note })

  /*
   * Fit the outline handle into the slot. No deps: jumpTo is new every render; refitting once
   * per render is the least fuss, and it is just one object assignment. Cleared on unmount, so
   * the floating group does not pop an outline for a document that no longer exists.
   */
  useEffect(() => {
    if (outlineSlot) outlineSlot.current = outline.length ? { items: outline, activeIndex, jump: jumpTo } : null
  })
  useEffect(() => {
    const slot = outlineSlot
    return () => {
      if (slot) slot.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Quote highlight: tap a passage in the chat bubble → flash the corresponding text back in the body (see note/useQuoteHighlight)
  useQuoteHighlight({ bodyRef, content, html })

  /*
   * Entering from a topology card's annotation statistics: once this teaching doc mounts (or
   * the body updates), flash the annotation pending reveal. The request is not consumed while
   * the body has not arrived; it retries when content changes. A note tab does not steal a
   * teaching request for the same node.
   */
  useEffect(() => {
    if (doc.kind !== 'teaching' || !active) return
    return subscribeAnnotationJump((jump) => {
      if (jump.target !== 'teaching' || jump.nodeId !== node.id) return
      if (jump.action === 'edit') {
        editAnnotationRef.current(jump.annotation)
        finishAnnotationJump(jump)
        return
      }
      const body = bodyRef.current
      if (!body || !content.trim()) return
      if (
        revealAnnotationById(body, annotationDomKey(jump.annotation)) ||
        revealAnnotation(body, jump.annotation.term, jump.annotation.occurrence ?? 0)
      ) {
        finishAnnotationJump(jump)
      } else {
        onWarn?.(t('That spot is no longer in the document'))
        finishAnnotationJump(jump)
      }
    })
  }, [content, doc.kind, active, node.id, onWarn])

  /*
   * Memory mode (teaching docs only; button on DocFloat): block elements in the body are
   * masked by a persisted random seed and revealed on hover — active-recall self-test. Notes
   * go through TyporaLiveEditor (editing state) and are not masked; the key is computed once in
   * the button (GroupBody→DocFloat) and once here, so the formula must match.
   */
  useMemoryMode({
    bodyRef,
    docKey: doc.kind === 'teaching' ? memoryDocKey(node.id, doc.kind, doc.note) : undefined,
    // While the Agent is writing, the mask is suspended: the body is replaced every few dozen ms; repeated full re-cutting would freeze the main thread
    suspended: agentRunning === true,
  })

  // Global marks apply cross-document by term: global marks opened on other nodes are laid onto
  // this body copy too.
  // Local marks belong only to their own body copy (written in node.annotations) and are not
  // merged from here.
  const mergedAnnotations = useMemo(() => {
    const globalFromKnowledge: Annotation[] = (goalKnowledge ?? [])
      .filter(
        (k): k is typeof k & { annotation: Annotation } =>
          Boolean(k.annotation) &&
          k.annotation!.global === true &&
          k.annotation!.kind !== 'understand' &&
          k.sourceNodeId !== node.id,
      )
      .map((k) => ({ ...k.annotation, id: k.annotation.id ?? k.id, term: k.term }))
    return [...node.annotations, ...globalFromKnowledge]
  }, [node.annotations, goalKnowledge, node.id])

  /**
   * This page's adaptation to the content-rendering display layer: annotations still write to
   * the node; the rest (mark toggle, which mark the gloss panel opens on, gloss add/edit/delete)
   * is all handled by the generic controller. `update` goes through whole-entry replacement;
   * the controller computes glosses / primaryGlossId / global and hands them back.
   */
  /** Global marks laid over from other documents: read-only; editing goes to the source */
  const readonlyIds = useMemo(() => {
    const own = new Set(node.annotations.map((a) => annotationDomKey(a)))
    const out = new Set<string>()
    for (const a of mergedAnnotations) {
      const id = annotationDomKey(a)
      if (!own.has(id)) out.add(id)
    }
    return out
  }, [mergedAnnotations, node.annotations])

  const surfaceStore = useMemo<SurfaceAnnotationStore>(
    () => ({
      annotations: mergedAnnotations,
      readonlyIds,
      save: ({ term, body, style, occurrence, anchor, existingId }) => {
        onSaveAnnotation?.(term, body, style, occurrence, anchor, existingId)
      },
      remove: (id) => onDeleteAnnotation?.(id),
      update: (annotation) => {
        const id = annotation.id ?? annotationDomKey(annotation)
        // Hand the whole entry back: anchor (global/local swap changes the anchor), glosses,
        // current/first gloss, and global must all persist. global / localAnchor must be given
        // explicitly to express "turn off global and clear the anchor backup".
        onUpdateAnnotation?.(id, {
          ...annotation,
          id,
          global: annotation.global === true,
          localAnchor: annotation.localAnchor ?? null,
          firstGlossId: annotation.firstGlossId ?? null,
          // null clears the field (theme reset); undefined would leave the old style untouched
          style: annotation.style ?? null,
        })
      },
    }),
    [mergedAnnotations, readonlyIds, onSaveAnnotation, onDeleteAnnotation, onUpdateAnnotation],
  )

  /** Tab context for AI gloss / follow-up: context excerpt computed fresh from the annotated term */
  const aiContext = (term: string, occurrence = 0): UnderstandTabContext => ({
    kind: doc.kind === 'note' ? 'note' : 'doc',
    title: doc.kind === 'note' ? `${node.title} · ${t('Note "{0}"', doc.note ?? '')}` : node.title,
    detail: doc.kind === 'note' ? t('Note document') : t('Study document'),
    surroundings: excerptAround(content, term, occurrence),
  })

  const selection = useSurfaceSelection({
    rootRef: bodyRef,
    content,
    html,
    store: surfaceStore,
    aiContext,
    onToast: onWarn,
  })
  // Tap "edit" in topology cards / annotation statistics: open this mark's gloss panel directly
  editAnnotationRef.current = (a) => selection.openGloss(annotationDomKey(a), a.term, 'browse')


  /*
   * The zero-arg "generate teaching doc" callback handed to DocBody.
   *
   * DocBody's comparator compares this prop explicitly, so it must keep the **same identity
   * every round**: the upper layer gives a stable (node) => void, and node is the same object
   * while unchanged in the store, so the closure useMemo'd here is reused throughout;
   * otherwise every workspace render would re-render the body.
   */
  const generateDoc = useMemo(
    () => (onGenerateDoc ? () => onGenerateDoc(node) : undefined),
    [onGenerateDoc, node],
  )

  const headerTime = node.updatedAt || node.createdAt || Date.now()
  const headerTags = useMemo(
    () =>
      Array.from(
        new Set(
          (node.tags ?? [])
            .map((tag) => tag.trim())
            .filter(Boolean),
        ),
      ).slice(0, 4),
    [node.tags],
  )
  const header = useMemo(
    () => (
      <header
        data-doc-header="1"
        style={{ '--doc-scale': String(docScale) } as CSSProperties}
        className="doc-header shrink-0 border-b border-line/40 pb-3 pt-0"
      >
        <div className="flex w-full min-w-0 flex-col gap-0.5">
          <h1
            title={node.title}
            className="doc-header-title max-w-full truncate text-center font-semibold text-ink-strong"
          >
            {node.title}
          </h1>
          <div className="doc-header-meta flex w-full min-w-0 items-center justify-between gap-3 text-ink-faint">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
              {headerTags.map((tag, index) => (
                <span key={tag} className="max-w-[14rem] truncate">
                  {index > 0 && <span aria-hidden="true" className="mr-2 text-ink-faint/70">·</span>}
                  #{tag}
                </span>
              ))}
            </div>
            <time className="shrink-0 tabular-nums" dateTime={new Date(headerTime).toISOString()}>
              {t('Updated {0}', formatLocalDateTime(headerTime))}
            </time>
          </div>
        </div>
      </header>
    ),
    [docScale, headerTags, headerTime, node.title, locale],
  )

  return (
    <div ref={rootRef} className="print-flat relative flex min-h-0 flex-1 flex-col bg-card">
      {/* Body. The document-switching label is not here — it lives in the DocBar row at the
          top of the document area, alongside the exam entry (see LearnWorkspace) */}
      <div className="print-flat flex min-h-0 flex-1 flex-col">
        {/* The whole body block (scroll container, body, placeholder, footer), see note/DocBody */}
        <DocBody
          header={header}
          scrollRef={scrollRef}
          bodyRef={bodyRef}
          pending={pending}
          agentRunning={agentRunning}
          onGenerateDoc={generateDoc}
          onManualWrite={onManualWrite}
          kind={doc.kind}
          active={active}
          nodeId={node.id}
          content={content}
          html={html}
          annotations={mergedAnnotations}
          knownConceptKeys={knownConceptKeys}
          resolveLocalImage={resolveLocalImage}
          onLearnConcept={onLearnConcept}
          onEditContent={onEditContent}
          notepads={doc.kind === 'teaching' ? notepads : undefined}
          onUpdateNotepad={handleUpdateNotepad}
          onDeleteNotepad={handleDeleteNotepad}
          onMoveNotepad={handleMoveNotepad}
          onPatchNotepad={handlePatchNotepad}
          // Selection menu floats over this body layer: the generic controller gives the node; open/close and positioning are in the surface layer
          overlay={selection.overlay}
        />

        {/* Follow-up window; the marker tip lives in the shared GlossPanel overlay */}
        {selection.tipPanel}
        {selection.chatPanel}
      </div>

      {/* Body context menu (copy / paste / reveal source): fixed-position, mounted on the root
          node rather than inside the body, so the scroll container's overflow does not clip it
          (see note/useDocContextMenu) */}
      {ctxMenuMounted && (
        <DocContextMenu
          menu={ctxMenu}
          menuRef={ctxMenuRef}
          closing={ctxMenuClosing}
          canPaste={!!onEditContent}
          canReveal={!!onRevealSource}
          onCopy={ctxCopy}
          onPaste={ctxPaste}
          onReveal={ctxReveal}
          onClose={ctxMenuClose}
          onInsertNotepad={doc.kind === 'teaching' && onUpdateNotepads ? handleInsertNotepad : undefined}
        />
      )}

      {/*
        Font-size ratio hint: pinned to the document area's bottom-right, above the footer.
        Shared with the local file preview (see DocZoomHud).
      */}
      <DocZoomHud visible={zoomHud} pct={zoomPct} />
    </div>
  )
})

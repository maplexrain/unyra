/**
 * Gloss panel: the one marker-tip implementation shared by every tab (document / Markdown
 * preview / plain text / PDF / PPTX / DOCX / EPUB / HTML preview / web / super-doc).
 *
 * All glosses on one marker are managed here. The layout is the marker tip's `.moji-tip` card:
 * - level 1: show only the gloss **currently in use** at this spot; manage / follow-up / unmark
 *   at the bottom;
 * - level 2: single-row list of all glosses + the two entries "AI gloss" and "manual gloss";
 * - level 3: add or edit one gloss (dismissing on blank area saves first automatically).
 *
 * The two marker kinds share this UI, but the "primary gloss" semantics differ:
 * - local marker: each spot has its own gloss; the primary is called **current gloss** — it only
 *   decides which one shows at this spot;
 * - global marker: pinned to the term; the primary is called **first gloss** — every occurrence
 *   of the same term without a separate marker shows it; spots already marked separately still
 *   show their own current gloss, unaffected.
 *
 * The panel itself touches no storage; all read/write goes through props callbacks.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { Gloss, GlossKind } from '../../../learn/types'
import { clamp } from '../../../lib/num'
import { newGlossId } from '../../../learn/annotationModel'
import {
  generateUnderstandGloss,
  type UnderstandRequest,
  type UnderstandTabContext,
} from '../../../learn/ai/understand'
import { renderNote } from '../../../lib/markdown'
import type { GlossOpenMode } from '../../../lib/annotation/mount'
import { ANNOT_TIP, annotTipWidth } from '../../../../shared/annotationTipDefs'
import { t } from '../../../i18n'
import type { HighlightColorKey } from '../../../../shared/annotationHighlights'
import { HighlightTipRow } from '../selection/HighlightColorPicker'

/** Same width as the document tip (shared definition); the three tabs' gloss panels do not each keep their own size */
const PANEL_W = annotTipWidth('note')
const LEVEL1_MAX_H = 282
const LEVEL_MAX_H = 600
const GAP = 10

/** Same stroke icon set used by the shared tip card (GlossPanel) */
const ICON = {
  star: '<path d="M8 2.2l1.75 3.55 3.9.57-2.82 2.75.66 3.9L8 11.13l-3.49 1.84.66-3.9L2.35 6.32l3.9-.57z"/>',
  ask: '<path d="M3 3.6h10v6.8H8.2L5.4 13V10.4H3z"/>',
  edit: '<path d="M11.2 2.8l2 2L6.2 11.8l-2.7.7.7-2.7z"/>',
  del: '<path d="M3.4 4.6h9.2M6.4 4.6V3.1h3.2v1.5M4.9 4.6l.6 8.2h5l.6-8.2"/>',
  gear: '<circle cx="8" cy="8" r="2.1"/><path d="M8 1.9v1.2M8 12.9v1.2M1.9 8h1.2M12.9 8h1.2M3.7 3.7l.9.9M11.4 11.4l.9.9M12.3 3.7l-.9.9M4.6 11.4l-.9.9"/>',
  back: '<path d="M10 3.2L5.2 8l4.8 4.8"/>',
  plus: '<path d="M8 3.2v9.6M3.2 8h9.6"/>',
} as const

function icon(paths: string, size = 13): ReactNode {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: paths }}
    />
  )
}


/** Measured box of the marked element in host viewport coordinates (used to hug a hovered mark) */
export interface GlossMarkerRect {
  left: number
  top: number
  width: number
  height: number
}

/** Placed hugging the selection point: flip upward when no room below; width and height both clamped to the viewport */
function place(anchor: { x: number; y: number } | undefined, level: 1 | 2 | 3): { left: number; top: number; maxHeight: number } {
  if (typeof window === 'undefined') return { left: 24, top: 24, maxHeight: LEVEL_MAX_H }
  const vw = window.innerWidth
  const vh = window.innerHeight
  const cap = level === 1 ? LEVEL1_MAX_H : LEVEL_MAX_H
  const maxHeight = Math.min(cap, vh - 16)
  if (!anchor) {
    return { left: Math.max(8, vw - PANEL_W - 18), top: Math.max(8, (vh - maxHeight) / 2), maxHeight }
  }
  const left = clamp(anchor.x - 18, 8, Math.max(8, vw - PANEL_W - 8))
  const belowSpace = vh - anchor.y - GAP - 8
  const aboveSpace = anchor.y - GAP - 8
  const below = belowSpace >= maxHeight || belowSpace >= aboveSpace
  if (below) return { left, top: anchor.y + GAP, maxHeight: Math.min(maxHeight, Math.max(140, belowSpace)) }
  return {
    left,
    top: Math.max(8, anchor.y - GAP - Math.min(maxHeight, aboveSpace)),
    maxHeight: Math.min(maxHeight, Math.max(140, aboveSpace)),
  }
}

/**
 * Position the card against a hovered mark. Anchors the near edge with `bottom` / `top` so
 * content growth always flows away from the mark; falls back below when above is too tight.
 * Also returns which side the card sits on and the arrow offset so the pointer triangle can
 * hug the mark (same geometry as the old doc/PDF tips, see shared/annotationTipDefs).
 */
function placeAtMarker(
  rect: GlossMarkerRect,
  level: 1 | 2 | 3,
): { style: CSSProperties; side: 'top' | 'bottom'; arrowLeft: number } {
  if (typeof window === 'undefined') {
    return { style: { left: 24, top: 24, maxHeight: LEVEL_MAX_H }, side: 'bottom', arrowLeft: 24 }
  }
  const vw = window.innerWidth
  const vh = window.innerHeight
  const width = Math.min(PANEL_W, Math.max(160, vw - 16))
  const cx = rect.left + rect.width / 2
  const left = clamp(cx - width / 2, 8, Math.max(8, vw - width - 8))
  const cap = Math.min(level === 1 ? Math.max(LEVEL1_MAX_H, 250) : LEVEL_MAX_H, vh - 16)
  const rectBottom = rect.top + rect.height
  const aboveSpace = rect.top - GAP - 8
  const belowSpace = vh - rectBottom - GAP - 8
  const above = aboveSpace >= 150 || aboveSpace >= belowSpace
  const maxHeight = Math.max(96, Math.min(cap, above ? aboveSpace : belowSpace))
  const style: CSSProperties = {
    left,
    width,
    maxWidth: 'calc(100vw - 16px)',
    maxHeight,
  }
  const arrowLeft = clamp(cx - left, ANNOT_TIP.arrowMinInset, width - ANNOT_TIP.arrowMinInset)
  if (above) {
    // `bottom` anchors to the top of the mark even before the browser knows the card's height
    return { style: { ...style, bottom: vh - rect.top + GAP, top: 'auto' }, side: 'top', arrowLeft }
  }
  return { style: { ...style, top: rectBottom + GAP, bottom: 'auto' }, side: 'bottom', arrowLeft }
}

interface Props {
  term: string
  glosses: Gloss[]
  /** Primary gloss: global marker = first gloss, local marker = current gloss */
  primaryGlossId?: string
  global: boolean
  /** This marker comes from another document (a global marker spread over): read-only here; edits go back to the source document */
  readOnly?: boolean
  /** Whether this tab can open a global marker (DOM body can; PDF has no text stream to spread over) */
  globalSupported?: boolean
  /** Initial action on open: ai = generate directly, manual = go straight to the edit page */
  mode: GlossOpenMode
  /** Force an initial level (e.g. "manage glosses" opens level 2 even when a gloss exists) */
  initialLevel?: 1 | 2 | 3
  /** Tab context needed for AI gloss; when omitted, manual entry only */
  tab?: UnderstandTabContext
  anchor?: { x: number; y: number }
  /** Hovered/clicked mark rect in host viewport coordinates; takes precedence over `anchor` */
  markerRect?: GlossMarkerRect
  /** Hover lifecycle hooks used by controllers that open the card on marker hover */
  onMouseEnter?: () => void
  onMouseLeave?: () => void
  /** Any pointer/focus interaction inside the card: the controller pins it so mouse-out won't close it */
  onInteract?: () => void
  /** Add or rewrite one gloss */
  onSaveGloss: (gloss: Gloss) => void
  onDeleteGloss: (id: string) => void
  /** Set as primary gloss: under a global marker it is the "first gloss", under a local marker the "current gloss" */
  onSetPrimary: (id: string) => void
  onToggleGlobal: (next: boolean) => void
  /** Current mark color; omitted / 'theme' follows app theme */
  highlight?: HighlightColorKey
  /** Change the mark's background color (level-1 / level-2 color row) */
  onSetHighlight?: (color: HighlightColorKey) => void
  /** Delete this marker (glosses deleted along with it) */
  onUnmark?: () => void
  /** Follow up on one gloss (each tab opens its own follow-up window) */
  onFollowUp: (gloss: Gloss, anchor?: { x: number; y: number }) => void
  onClose: () => void
}

export function GlossPanel({
  term,
  glosses,
  primaryGlossId,
  global,
  readOnly = false,
  globalSupported = true,
  mode,
  initialLevel,
  tab,
  anchor,
  markerRect,
  onMouseEnter,
  onMouseLeave,
  onInteract,
  onSaveGloss,
  onDeleteGloss,
  onSetPrimary,
  onToggleGlobal,
  highlight,
  onSetHighlight,
  onUnmark,
  onFollowUp,
  onClose,
}: Props) {
  const primaryId = primaryGlossId ?? glosses[0]?.id
  const shown = glosses.find((g) => g.id === primaryId) ?? glosses[0]
  /** Detail page: with no gloss there is no level-1 view, go straight to level 2 */
  const [level, setLevel] = useState<1 | 2 | 3>(() => {
    if (readOnly) return 1
    if (initialLevel) return initialLevel
    return mode === 'manual' ? 3 : mode === 'ai' ? 2 : glosses.length ? 1 : 2
  })
  const [draft, setDraft] = useState('')
  /** Manual gloss defaults to "word gloss" storage; the editor no longer lets the user pick, same as the document tip */
  const kind: GlossKind = 'word'
  const [editing, setEditing] = useState<Gloss | null>(null)
  const [busy, setBusy] = useState(false)
  /** Placeholder gloss id shown in level 2 while an AI gloss is being generated */
  const [pendingAiId, setPendingAiId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [unmarkPending, setUnmarkPending] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const aliveRef = useRef(true)
  const glossesRef = useRef(glosses)
  glossesRef.current = glosses
  const abortRef = useRef<AbortController | null>(null)
  const unmarkTimer = useRef<number | null>(null)
  const pos = place(anchor, level)
  const placement = markerRect ? placeAtMarker(markerRect, level) : null
  const style: CSSProperties = placement
    ? placement.style
    : { left: pos.left, top: pos.top, width: PANEL_W, maxWidth: 'calc(100vw - 16px)', maxHeight: pos.maxHeight }

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      abortRef.current?.abort()
      if (unmarkTimer.current !== null) window.clearTimeout(unmarkTimer.current)
    }
  }, [])

  /** Persist the editor content: empty is not written; editing an existing one keeps its id and source */
  const commitDraft = useCallback(() => {
    const body = draft.trim()
    if (!body) return
    if (editing) onSaveGloss({ ...editing, body })
    else onSaveGloss({ id: newGlossId(), body, kind, source: 'manual', createdAt: Date.now() })
    setDraft('')
    setEditing(null)
  }, [draft, editing, kind, onSaveGloss])

  const openEditor = (gloss: Gloss | null) => {
    setEditing(gloss)
    setDraft(gloss?.body ?? '')
    setLevel(3)
  }

  /** Dismiss on blank area = auto-save (only the cancel button discards) */
  const closeWithSave = useCallback(() => {
    if (level === 3) commitDraft()
    onClose()
  }, [level, commitDraft, onClose])

  useEffect(() => {
    const onDown = (e: Event) => {
      const root = rootRef.current
      if (!root || root.contains(e.target as Node)) return
      closeWithSave()
    }
    document.addEventListener('mousedown', onDown, true)
    return () => document.removeEventListener('mousedown', onDown, true)
  }, [closeWithSave])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // Same as the document tip: Esc at level 3 returns to the list without saving; closing on blank area auto-saves
      if (level === 3) {
        setDraft('')
        setEditing(null)
        setLevel(2)
      } else if (level === 2) {
        setLevel(1)
      } else {
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [level, onClose])

  const generate = () => {
    if (busy || !tab || readOnly) return
    // A live controller from the current render tick means a request is already in flight;
    // an aborted one is left over from StrictMode's simulated unmount and may be replaced.
    if (abortRef.current && !abortRef.current.signal.aborted) return
    const pendingId = newGlossId()
    setBusy(true)
    setPendingAiId(pendingId)
    setError('')
    const ac = new AbortController()
    abortRef.current = ac
    const request: UnderstandRequest = { term, tab }
    void generateUnderstandGloss({
      request,
      signal: ac.signal,
      onWrite: () => {
        // No landing point while generating: the body is written in one pass after resolve
      },
    })
      .then(({ body, kind: aiKind }) => {
        if (!aliveRef.current || abortRef.current !== ac) return
        // If this marker had no gloss before, the generated one is the only gloss → level 1
        const onlyGloss = glossesRef.current.length === 0
        onSaveGloss({ id: pendingId, body, kind: aiKind, source: 'ai', createdAt: Date.now() })
        setPendingAiId(null)
        setLevel(onlyGloss ? 1 : 2)
      })
      .catch((err: unknown) => {
        if (!aliveRef.current || ac.signal.aborted || abortRef.current !== ac) return
        setPendingAiId(null)
        setError(err instanceof Error ? err.message : t('Failed to generate definition; try again'))
      })
      .finally(() => {
        // A superseded request (StrictMode's first simulated run) must not clear the live request's busy/controller
        if (abortRef.current !== ac) return
        abortRef.current = null
        if (aliveRef.current) setBusy(false)
      })
  }

  // When entering from the selection menu as "AI gloss", start right away; no need to click again
  const started = useRef(false)
  useEffect(() => {
    if (mode !== 'ai' || started.current || !tab || readOnly) return
    started.current = true
    generate()
    return () => {
      // Clear the guard on cleanup: in dev StrictMode the mount effect runs setup → cleanup → setup,
      // and the simulated cleanup aborts the first request; the second setup must be allowed to retry it.
      started.current = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, readOnly])

  const saveManual = () => {
    if (!draft.trim()) return
    // Adding the first gloss skips the list and lands straight on the level-1 reading page;
    // if other glosses already exist, go back to the level-2 manager as before.
    const firstGloss = !editing && glosses.length === 0
    commitDraft()
    setLevel(firstGloss ? 1 : 2)
  }

  const cancelEdit = () => {
    setDraft('')
    setEditing(null)
    setLevel(2)
  }

  const askUnmark = () => {
    if (!onUnmark) return
    if (!glosses.length || unmarkPending) {
      if (unmarkTimer.current !== null) window.clearTimeout(unmarkTimer.current)
      setUnmarkPending(false)
      onUnmark()
      return
    }
    setUnmarkPending(true)
    if (unmarkTimer.current !== null) window.clearTimeout(unmarkTimer.current)
    unmarkTimer.current = window.setTimeout(() => setUnmarkPending(false), 3000)
  }

  const globalToggle =
    !readOnly && globalSupported ? (
      <label className="moji-tip-head-check" title={t('Global mark: every occurrence shows the primary definition')}>
        <input type="checkbox" checked={global} onChange={(e) => onToggleGlobal(e.target.checked)} />
      </label>
    ) : null

  const head = (back: boolean, meta: string) => (
    <div className="moji-tip-head">
      {back && (
        <button
          type="button"
          className="moji-tip-back"
          title={t('Back')}
          aria-label={t('Back')}
          onClick={() => setLevel(level === 3 ? 2 : 1)}
        >
          {icon(ICON.back)}
        </button>
      )}
      <span className="moji-tip-term">{term}</span>
      <span className="moji-tip-meta">{meta}</span>
      {!back && globalToggle}
    </div>
  )

  const metaOf = () => {
    if (level === 1) {
      const idx = shown ? glosses.findIndex((g) => g.id === shown.id) : -1
      return [
        idx >= 0 ? t('Definition {0} of {1}', idx + 1, glosses.length) : t('{0} explanations', glosses.length),
        global ? t('Global') : '',
      ]
        .filter(Boolean)
        .join(' · ')
    }
    if (level === 3) return editing ? t('Edit definition') : t('New definition')
    const total = glosses.length + (pendingAiId ? 1 : 0)
    return [t('{0} explanations', total), global ? t('Global') : ''].filter(Boolean).join(' · ')
  }

  const highlightRow = !readOnly && onSetHighlight ? (
    <HighlightTipRow value={highlight ?? 'theme'} onChange={onSetHighlight} />
  ) : null

  const browse = () => (
    <>
      {highlightRow}
      {head(false, metaOf())}
      {shown && shown.body.trim() ? (
        <div className="moji-tip-content" dangerouslySetInnerHTML={{ __html: renderNote(shown.body) }} />
      ) : (
        <div className="moji-tip-empty">{t('No explanation yet')}</div>
      )}
      {readOnly ? (
        <div className="moji-tip-foot">
          <span className="moji-tip-note">{t('Global mark from another document; read-only')}</span>
        </div>
      ) : (
        <div className="moji-tip-more-row">
          <button type="button" className="moji-tip-more" onClick={() => setLevel(2)}>
            {icon(ICON.gear)}
            <span>{glosses.length ? t('Manage definitions') : t('Add definition')}</span>
          </button>
          {shown && (
            <button
              type="button"
              className="moji-tip-more"
              title={t('Follow up')}
              onClick={() => onFollowUp(shown, anchor)}
            >
              {icon(ICON.ask)}
              <span>{t('Follow up')}</span>
            </button>
          )}
          {onUnmark && (
            <button
              type="button"
              className={`moji-tip-more${unmarkPending ? ' is-danger' : ''}`}
              onClick={askUnmark}
            >
              {icon(ICON.del)}
              <span>{unmarkPending ? t('Confirm removing mark') : t('Remove highlight')}</span>
            </button>
          )}
        </div>
      )}
    </>
  )

  const manage = () => (
    <>
      {highlightRow}
      {head(true, metaOf())}
      <div className="moji-tip-list">
        {glosses.length || pendingAiId ? (
          <>
            {glosses.map((gloss) => {
            const isPrimary = gloss.id === shown?.id
            return (
              <div
                key={gloss.id}
                className={`moji-tip-row moji-tip-row-manage${isPrimary ? ' is-primary' : ''}`}
                data-gloss={gloss.id}
              >
                <span
                  className="moji-tip-text"
                  title={gloss.body}
                  data-gloss-pick={readOnly ? undefined : gloss.id}
                  onClick={readOnly ? undefined : () => onSetPrimary(gloss.id)}
                >
                  {gloss.body}
                </span>
                {!readOnly && (
                  <span className="moji-tip-btns">
                    <button
                      type="button"
                      title={isPrimary ? t(global ? 'Already the primary explanation' : 'Already the current explanation') : t(global ? 'Set as primary explanation' : 'Set as current explanation')}
                      aria-label={t(global ? 'Set as primary explanation' : 'Set as current explanation')}
                      className={isPrimary ? 'is-on' : undefined}
                      disabled={isPrimary}
                      onClick={() => onSetPrimary(gloss.id)}
                    >
                      {icon(ICON.star)}
                    </button>
                    <button
                      type="button"
                      title={t('Edit')}
                      aria-label={t('Edit')}
                      onClick={() => openEditor(gloss)}
                    >
                      {icon(ICON.edit)}
                    </button>
                    <button
                      type="button"
                      title={t('Delete')}
                      aria-label={t('Delete')}
                      onClick={() => onDeleteGloss(gloss.id)}
                    >
                      {icon(ICON.del)}
                    </button>
                  </span>
                )}
              </div>
            )
          })}
            {pendingAiId && (
              <div
                key={pendingAiId}
                className="moji-tip-row moji-tip-row-manage is-pending"
                data-gloss={pendingAiId}
                aria-busy="true"
                title={t('Generating…')}
              >
                <span className="moji-tip-text moji-tip-pending" role="status" aria-label={t('Generating…')}>
                  <span className="moji-tip-spinner" aria-hidden="true" />
                </span>
              </div>
            )}
          </>
        ) : (
          <div className="moji-tip-empty">{t('No definitions yet. Click "Manual definition" or let AI generate one.')}</div>
        )}
      </div>
      {!readOnly && (
        <div className="moji-tip-actions">
          <button type="button" className="moji-tip-action" disabled={busy || !tab} onClick={generate}>
            {icon(ICON.plus, 12)}
            <span>{busy ? t('Generating…') : t('AI definition')}</span>
          </button>
          <button type="button" className="moji-tip-action" onClick={() => openEditor(null)}>
            {icon(ICON.plus, 12)}
            <span>{t('Manual definition')}</span>
          </button>
        </div>
      )}
      {error && <div className="moji-tip-empty">{error}</div>}
      {!readOnly && !global && onUnmark && (
        <div className="moji-tip-foot">
          <button
            type="button"
            className={`moji-tip-unmark${unmarkPending ? ' is-danger' : ''}`}
            onClick={askUnmark}
          >
            {unmarkPending ? t('Confirm removing mark') : t('Remove highlight')}
          </button>
        </div>
      )}
    </>
  )

  const editor = () => (
    <>
      {head(true, metaOf())}
      <div className="moji-tip-editor">
        <textarea
          className="moji-tip-draft"
          rows={6}
          autoFocus
          value={draft}
          disabled={busy}
          placeholder={t('Write a definition (multi-line allowed)')}
          aria-label={t('Explanation')}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              saveManual()
            }
          }}
        />
        <div className="moji-tip-edit-actions">
          <button type="button" className="moji-tip-edit-btn" onClick={cancelEdit}>
            {t('Cancel')}
          </button>
          <button
            type="button"
            className="moji-tip-edit-btn is-primary"
            disabled={!draft.trim()}
            onClick={saveManual}
          >
            {t('Save')}
          </button>
        </div>
      </div>
    </>
  )

  return (
    <div
      ref={rootRef}
      className="moji-anno-pop moji-anno-pop-interactive moji-anno-pop-tip moji-tip-panel"
      data-level={level}
      data-kind="note"
      style={style}
      role="dialog"
      aria-label={t(global ? 'Global explanation · {0}' : 'Explanation · {0}', term)}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onMouseDown={(e) => {
        e.stopPropagation()
        onInteract?.()
      }}
      onFocusCapture={() => onInteract?.()}
      onClick={(e) => e.stopPropagation()}
    >
      {placement && (
        <span
          aria-hidden="true"
          className="moji-anno-arrow moji-anno-arrow-inline"
          data-dir={placement.side === 'top' ? 'down' : 'up'}
          data-kind="note"
          style={{
            left: `${placement.arrowLeft}px`,
            ...(placement.side === 'top'
              ? { bottom: `-${ANNOT_TIP.arrowInset}px`, top: 'auto' }
              : { top: `-${ANNOT_TIP.arrowInset}px`, bottom: 'auto' }),
          }}
        />
      )}
      <div className="moji-anno-body moji-anno-body-tip">
        <div className="moji-tip">{level === 1 ? browse() : level === 2 ? manage() : editor()}</div>
      </div>
    </div>
  )
}
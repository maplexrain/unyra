/**
 * This file owns the marker popup: hovering a marked segment shows the term, gloss list, and
 * add / edit gloss, plus positioning, show/hide, and event wiring.
 *
 * Convention (aligned with the product in one place): body highlighting has only the **marker**
 * kind; glosses hang on a marker, and one marker may have none or several. All gloss operations
 * happen in this one popup: list rows (right-side icons: set primary / follow-up / edit /
 * delete), plus one add input at the bottom. The primary gloss is named differently by marker
 * scope: a local marker calls it "current gloss", a global marker "primary gloss".
 */

import type { Annotation, Gloss } from '../../learn/types'
import { annotationDomKey, firstGlossOf, glossesOf, primaryGlossOf } from '../../learn/annotationModel'
import { t } from '../../i18n'
import { renderNote } from '../markdown'
import { applyAnnotation, renderOrder } from './dom'
import { ANNOT_TIP, ANNOT_TIP_CLASS } from '../../../shared/annotationTipDefs'

/** Opening action when the gloss panel opens (compat for old entry; the tip now shows everything together) */
export type GlossOpenMode = 'browse' | 'ai' | 'manual'

/**
 * Action callbacks on the marker popup; injected by the upper layer, cleared on detach.
 *
 * `lookup` is the popup's content source: after each action the popup re-reads the latest
 * annotation, so adding/removing glosses or swapping the primary gloss doesn't require the
 * upper layer to push another props copy in.
 */
export interface AnnotationActions {
  lookup?: (id: string) => Annotation | undefined
  /** This marker is a global marker laid over from another document: read-only */
  isReadOnly?: (id: string) => boolean
  /** Whether this body can open a global marker (default yes) */
  globalSupported?: boolean
  addGloss?: (id: string, body: string) => void
  updateGloss?: (id: string, glossId: string, body: string) => void
  deleteGloss?: (id: string, glossId: string) => void
  setPrimary?: (id: string, glossId: string) => void
  /** Set as primary gloss: used under global state for unmarked same-word occurrences */
  setFirst?: (id: string, glossId: string) => void
  /** Have the model generate a gloss; Promise completion means persisted */
  generateGloss?: (id: string) => Promise<void>
  toggleGlobal?: (id: string, next: boolean) => void
  unmark?: (id: string) => void
  followUp?: (id: string, glossId: string, at: { x: number; y: number }) => void
}

/** Popup and arrow are global singletons: at most one shown at a time */
let popup: HTMLDivElement | null = null
let arrow: HTMLDivElement | null = null
let hideTimer: number | null = null
/** Really display:none only after the exit animation finishes (see hidePopup) */
let removeTimer: number | null = null
/** A callback registry, updated with the last mounted hydrate (one marker shown at a time) */
let actions: AnnotationActions = {}

/** The marker and target for the current popup */
let currentId = ''
let currentTarget: HTMLElement | null = null
/** Where the current popup sits on the global marker: true=laid-out fallback spot, false=its own originally marked spot */
let currentFallback = false
/** Whether "unmark" has entered second confirmation: with glosses it first turns into a confirm button in place */
let unmarkPending = false
let currentRoot: HTMLElement | null = null
let lastRect: { left: number; top: number; width: number; height: number } | null = null
/** Gloss id being edited; refreshes during editing don't overwrite the draft */
let editingId: string | null = null
/** AI generating in progress */
let busy = false
/** Level 1: read-only gloss body; level 2: add/remove/edit, primary gloss, global toggle */
let level: 1 | 2 | 3 = 1
/** User has opened the popup: no longer closes on mouse-out; only blank click or Esc closes */
let pinned = false
/**
 * The popup edge pinned to the marker. When expanding the level-2 page, this edge's Y doesn't
 * move: popup above the marker → pin the bottom edge (grows up); below → pin the top edge (grows
 * down).
 */
let edge: { side: 'top' | 'bottom'; y: number } | null = null
/** Timestamp of the last body scroll: scrolling swaps the elements under the cursor wholesale; don't collapse on mouseout during that */
let lastScrollAt = 0

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

/* ---------- Icons (16×16, stroke; consistent with the body style) ---------- */

const ICON = {
  check: '<path d="M3.2 8.4l3.1 3.1 6.4-6.6"/>',
  star: '<path d="M8 2.2l1.75 3.55 3.9.57-2.82 2.75.66 3.9L8 11.13l-3.49 1.84.66-3.9L2.35 6.32l3.9-.57z"/>',
  ask: '<path d="M3 3.6h10v6.8H8.2L5.4 13V10.4H3z"/>',
  edit: '<path d="M11.2 2.8l2 2L6.2 11.8l-2.7.7.7-2.7z"/>',
  del: '<path d="M3.4 4.6h9.2M6.4 4.6V3.1h3.2v1.5M4.9 4.6l.6 8.2h5l.6-8.2"/>',
  save: '<path d="M3.2 8.4l3.1 3.1 6.4-6.6"/>',
  cancel: '<path d="M4 4l8 8M12 4l-8 8"/>',
  gear: '<circle cx="8" cy="8" r="2.1"/><path d="M8 1.9v1.2M8 12.9v1.2M1.9 8h1.2M12.9 8h1.2M3.7 3.7l.9.9M11.4 11.4l.9.9M12.3 3.7l-.9.9M4.6 11.4l-.9.9"/>',
  back: '<path d="M10 3.2L5.2 8l4.8 4.8"/>',
  plus: '<path d="M8 3.2v9.6M3.2 8h9.6"/>',
}

function iconSvg(paths: string): string {
  return (
    '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" ' +
    'stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    paths +
    '</svg>'
  )
}

/* ---------- Content ---------- */

/**
 * The gloss shown here now: a global marker uses the current gloss only at its own originally
 * marked spot, the primary gloss at laid-out fallback spots elsewhere; a local marker uses the
 * current gloss.
 */
function shownGlossNow(anno: Annotation): Gloss | null {
  return anno.global === true && currentFallback ? firstGlossOf(anno) : primaryGlossOf(anno)
}

function shownIdOf(anno: Annotation): string {
  return shownGlossNow(anno)?.id ?? ''
}

function readOnlyOf(id: string): boolean {
  return actions.isReadOnly?.(id) === true
}

/** Inline icon button: selected state disabled but keeps its place, row width doesn't jump */
function rowButton(act: string, title: string, paths: string, on: boolean): string {
  return (
    `<button type="button" data-gloss-act="${act}" title="${esc(title)}" aria-label="${esc(title)}"` +
    (on ? ' class="is-on" disabled' : '') +
    `>${iconSvg(paths)}</button>`
  )
}

function headHtml(
  anno: Annotation,
  back: boolean,
  metaOverride?: string,
  globalToggle = false,
): string {
  const meta =
    metaOverride ??
    [t('{0} 条释义', glossesOf(anno).length), anno.global === true ? t('全局') : '']
      .filter(Boolean)
      .join(' · ')
  const globalBox = globalToggle
    ? `<label class="moji-tip-head-check" title="${esc(t('全局标记：全文同词都会显示第一释义'))}">` +
      `<input type="checkbox" data-tip-act="global"${anno.global === true ? ' checked' : ''}/>` +
      `</label>`
    : ''
  return (
    `<div class="moji-tip-head">` +
    (back
      ? `<button type="button" class="moji-tip-back" data-tip-act="back" title="${esc(t('返回'))}" aria-label="${esc(t('返回'))}">${iconSvg(ICON.back)}</button>`
      : '') +
    `<span class="moji-tip-term">${esc(anno.term)}</span>` +
    `<span class="moji-tip-meta">${esc(meta)}</span>` +
    globalBox +
    `</div>`
  )
}

/**
 * Level 1: show only the **gloss body in use here**, plus one button into the level-2 page.
 *
 * No gloss list anymore: to see / switch / add / remove a gloss, click "manage glosses" into the
 * level-2 page.
 */
function browseHtml(anno: Annotation, readOnly: boolean): string {
  const list = glossesOf(anno)
  const shown = shownGlossNow(anno)
  const body = shown?.body.trim() ?? ''
  const content = body
    ? `<div class="moji-tip-content">${renderNote(body)}</div>`
    : `<div class="moji-tip-empty">${esc(t('还没有释义'))}</div>`

  const foot = readOnly
    ? `<div class="moji-tip-foot"><span class="moji-tip-note">${esc(t('来自另一份文档的全局标记，只能查看'))}</span></div>`
    : `<div class="moji-tip-more-row">` +
      `<button type="button" class="moji-tip-more" data-tip-act="manage">` +
      iconSvg(ICON.gear) +
      `<span>${esc(list.length ? t('管理释义') : t('添加释义'))}</span>` +
      `</button>` +
      (shown && actions.followUp
        ? `<button type="button" class="moji-tip-more" data-tip-act="ask" title="${esc(t('追问'))}">` +
          iconSvg(ICON.ask) +
          `<span>${esc(t('追问'))}</span>` +
          `</button>`
        : '') +
      (actions.unmark
        ? `<button type="button" class="moji-tip-more${unmarkPending ? ' is-danger' : ''}" data-tip-act="unmark">` +
          iconSvg(ICON.del) +
          `<span>${esc(unmarkPending ? t('确认取消标记') : t('取消标记'))}</span>` +
          `</button>`
        : '') +
      `</div>`
  const idx = shown ? list.findIndex((g) => g.id === shown.id) : -1
  const metaOverride = list.length
    ? [
        idx >= 0 ? t('第 {0} / {1} 条', idx + 1, list.length) : t('{0} 条释义', list.length),
        anno.global === true ? t('全局') : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : undefined
  const globalToggle = !readOnly && actions.globalSupported !== false && !!actions.toggleGlobal
  return headHtml(anno, false, metaOverride, globalToggle) + content + foot
}

/** One row in the level-2 page: body + primary / edit / delete (clicking the body sets it as current gloss) */
function rowHtml(
  gloss: Gloss,
  firstId: string,
  shownId: string,
  readOnly: boolean,
): string {
  const gid = esc(gloss.id)
  const isFirst = gloss.id === firstId
  const canFirst = actions.globalSupported !== false && !!actions.setFirst
  const btns = readOnly
    ? ''
    : `<span class="moji-tip-btns">` +
      (canFirst
        ? rowButton('first', isFirst ? t('已是第一释义') : t('设为第一释义'), ICON.star, isFirst)
        : '') +
      rowButton('edit', t('编辑'), ICON.edit, false) +
      rowButton('del', t('删除'), ICON.del, false) +
      '</span>'
  return (
    `<div class="moji-tip-row moji-tip-row-manage${gloss.id === shownId ? ' is-primary' : ''}" data-gloss="${gid}">` +
    `<span class="moji-tip-text"${readOnly ? '' : ` data-gloss-pick="${gid}"`} title="${esc(gloss.body)}">${esc(gloss.body)}</span>` +
    btns +
    '</div>'
  )
}

/** Bottom of level-2 page: two add entries, AI generates directly, manual goes to the level-3 edit page */
function actionsHtml(): string {
  return (
    `<div class="moji-tip-actions">` +
    `<button type="button" class="moji-tip-action" data-tip-act="ai"${busy || !actions.generateGloss ? ' disabled' : ''}>` +
    iconSvg(ICON.plus) +
    `<span>${esc(busy ? t('生成中…') : t('AI 释义'))}</span>` +
    `</button>` +
    `<button type="button" class="moji-tip-action" data-tip-act="manual">` +
    iconSvg(ICON.plus) +
    `<span>${esc(t('手动释义'))}</span>` +
    `</button>` +
    `</div>`
  )
}

/** Level 3: add or edit one gloss; only this one thing */
function editHtml(anno: Annotation, glossId: string | null): string {
  const gloss = glossId ? glossesOf(anno).find((g) => g.id === glossId) : undefined
  const value = gloss?.body ?? ''
  return (
    headHtml(anno, true, glossId ? t('编辑释义') : t('新增释义')) +
    `<div class="moji-tip-editor">` +
    `<textarea class="moji-tip-draft" rows="6" placeholder="${esc(t('写一条释义，可多行'))}" aria-label="${esc(t('释义'))}">${esc(value)}</textarea>` +
    `<div class="moji-tip-edit-actions">` +
    `<button type="button" class="moji-tip-edit-btn" data-tip-act="cancel">${esc(t('取消'))}</button>` +
    `<button type="button" class="moji-tip-edit-btn is-primary" data-tip-act="save">${esc(t('保存'))}</button>` +
    `</div></div>`
  )
}

function footHtml(anno: Annotation, readOnly: boolean): string {
  if (readOnly) {
    return `<div class="moji-tip-foot"><span class="moji-tip-note">${esc(t('来自另一份文档的全局标记，只能查看'))}</span></div>`
  }
  const global = anno.global === true
  const canUnmark = !global && !!actions.unmark
  if (!canUnmark) return ''
  return (
    `<div class="moji-tip-foot">` +
    `<button type="button" class="moji-tip-unmark${unmarkPending ? ' is-danger' : ''}" data-tip-act="unmark">` +
    esc(unmarkPending ? t('确认取消标记') : t('取消标记')) +
    `</button>` +
    `</div>`
  )
}

/** Level 2: all gloss operations are here, still in this one popup */
function manageHtml(anno: Annotation, readOnly: boolean): string {
  const list = glossesOf(anno)
  const firstId = firstGlossOf(anno)?.id ?? ''
  const shownId = shownIdOf(anno)
  const rows = list.length
    ? list.map((g) => rowHtml(g, firstId, shownId, readOnly)).join('')
    : `<div class="moji-tip-empty">${esc(t('还没有释义。可以点「手动释义」，或让 AI 生成。'))}</div>`
  return (
    headHtml(anno, true) +
    `<div class="moji-tip-list">${rows}</div>` +
    (readOnly ? '' : actionsHtml()) +
    footHtml(anno, readOnly)
  )
}

function managedHtml(anno: Annotation, readOnly: boolean): string {
  if (level === 3) return editHtml(anno, editingId)
  return level === 1 ? browseHtml(anno, readOnly) : manageHtml(anno, readOnly)
}

/** With no upper-layer callbacks (other render scenarios), show read-only by dataset */
function fallbackHtml(): string {
  const body = popup?.dataset.body ?? ''
  const term = popup?.dataset.termText ?? ''
  const meta = popup?.dataset.metaText ?? ''
  const bodyHtml = body.trim()
    ? renderNote(body)
    : `<div class="moji-tip-empty">${esc(t('还没有释义。'))}</div>`
  return (
    `<div class="moji-tip-head"><span class="moji-tip-term">${esc(term)}</span>` +
    (meta ? `<span class="moji-tip-meta">${esc(meta)}</span>` : '') +
    `</div><div class="moji-tip-list moji-tip-list-readonly">${bodyHtml}</div>`
  )
}

/* ---------- Popup body ---------- */

function ensurePopup(doc: Document): { el: HTMLDivElement; tip: HTMLDivElement } {
  if (popup && popup.ownerDocument !== doc) {
    // A popup living in another document (host vs iframe surfaces) cannot be reused: detach its
    // document listener and build one owned by this document.
    popup.ownerDocument.removeEventListener('mousedown', onDocumentDown, true)
    popup.remove()
    arrow?.remove()
    popup = null
    arrow = null
  }
  if (!popup || !popup.isConnected) {
    popup = doc.createElement('div')
    popup.className = ANNOT_TIP_CLASS.root
    popup.style.display = 'none'
    arrow = doc.createElement('div')
    arrow.className = ANNOT_TIP_CLASS.arrow
    arrow.style.display = 'none'
    doc.body.append(popup, arrow)

    // Cancel auto-hide when the pointer enters the popup; collapse on leave
    popup.addEventListener('mouseenter', cancelHide)
    popup.addEventListener('mouseleave', scheduleHide)
    popup.addEventListener('click', onPopupClick)
    popup.addEventListener('keydown', onPopupKeyDown)
    popup.addEventListener('change', onPopupChange)
    // Pin once opened: afterward mouse-out doesn't close it; only blank click / Esc closes
    popup.addEventListener('mousedown', pinPopup)
    // Close on blank click (clicking a marker in the body isn't blank; handed to hover switching)
    doc.addEventListener('mousedown', onDocumentDown, true)
    // Event delegation attached once; buttons rebuild with the content
    popup.addEventListener('focusin', (e) => {
      if ((e.target as Element | null)?.closest?.('.moji-tip-input, .moji-tip-edit')) {
        pinPopup()
      }
    })
    popup.dataset.ready = '1'
  }
  return { el: popup, tip: arrow as HTMLDivElement }
}

function currentAnnotation(): Annotation | undefined {
  return currentId ? actions.lookup?.(currentId) : undefined
}

function renderContent(): void {
  if (!popup) return
  const anno = currentAnnotation()
  const readOnly = currentId ? readOnlyOf(currentId) : false
  const inner = anno ? managedHtml(anno, readOnly) : fallbackHtml()
  popup.dataset.level = String(level)
  popup.innerHTML = `<div class="${ANNOT_TIP_CLASS.body} moji-anno-body-tip"><div class="moji-tip">${inner}</div></div>`
}

/** Re-pin to the marker after page switch: level-2 expands upward, level-1 auto-placed by space above/below */
function relayoutPopup(): void {
  if (!popup || !arrow) return
  const win = popup.ownerDocument.defaultView
  if (win) placePopup(popup, arrow, win)
}

function showPopup(target: HTMLElement, root?: HTMLElement, openLevel: 1 | 2 = 1): void {
  const id = target.dataset.annoId ?? ''
  if (!id) return
  const fallback = target.dataset.annoGlobal === '1'
  const doc = target.ownerDocument
  const win = doc.defaultView
  if (!win) return
  cancelHide()
  cancelRemove()
  // Moving around within the same marker (one annotation may span multiple spans): don't repaint, so editing/typing isn't interrupted
  if (
    currentId === id &&
    popup?.isConnected &&
    popup.ownerDocument === doc &&
    popup.style.display === 'block' &&
    !popup.classList.contains('moji-out')
  ) {
    const fallbackChanged = currentFallback !== fallback
    currentTarget = target
    currentFallback = fallback
    // Already open at the same spot: only cut to a deeper page; don't drag the user back from level-3 / level-2 to level-1
    const sameAnno = actions.lookup?.(id)
    const sameBody = sameAnno
      ? (shownGlossNow(sameAnno)?.body ?? '').trim()
      : (target.dataset.anno ?? '').trim()
    const wanted: 1 | 2 = openLevel > 1 || !sameBody ? 2 : 1
    if (wanted > level || fallbackChanged) {
      level = Math.max(level, wanted) as 1 | 2 | 3
      renderContent()
      relayoutPopup()
    }
    return
  }
  if (currentId !== id) {
    // Switched to another marker: save the level-3 draft first
    if (level === 3) commitDraft()
    editingId = null
    busy = false
    unmarkPending = false
    // Current gloss empty (or no gloss yet): go straight to level-2; new / manage both live on that page
    const anno = actions.lookup?.(id)
    const body = anno ? (shownGlossNow(anno)?.body ?? '').trim() : (target.dataset.anno ?? '').trim()
    level = openLevel > 1 || !body ? 2 : 1
    pinned = false
    edge = null
  }
  currentId = id
  currentTarget = target
  currentFallback = fallback
  currentRoot = root ?? target.parentElement ?? null
  popup = popup && popup.isConnected ? popup : null
  const { el, tip } = ensurePopup(doc)
  el.dataset.term = target.dataset.annoTerm ?? ''
  el.dataset.body = target.dataset.anno ?? ''
  el.dataset.termText = target.dataset.annoTerm ?? ''
  el.dataset.metaText = target.dataset.annoMeta ?? ''
  el.dataset.annoId = id
  el.dataset.kind = 'mark'
  el.classList.add(ANNOT_TIP_CLASS.interactive)
  renderContent()

  el.style.display = 'block'
  tip.style.display = 'block'
  tip.dataset.kind = 'mark'
  el.classList.remove('moji-in-soft', 'moji-out')
  tip.classList.remove('moji-fade-out')
  tip.classList.add('moji-fade-in')

  placePopup(el, tip, win)
}

function placePopup(el: HTMLDivElement, tip: HTMLDivElement, win: Window): void {
  const rect = currentTarget?.isConnected ? currentTarget.getBoundingClientRect() : lastRect
  if (!rect) return
  lastRect = { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
  const m = ANNOT_TIP
  const center = rect.left + rect.width / 2

  // Release the height cap first, measure the natural height of the current content once
  el.style.removeProperty('--annot-tip-max-h')
  let pr = el.getBoundingClientRect()

  let above: boolean
  let top: number
  if (!edge) {
    above = rect.top - pr.height - m.gap >= m.viewportMargin
    top = above ? rect.top - pr.height - m.gap : rect.top + rect.height + m.gap
    // Remember the edge pinned to the marker: afterward if content grows taller it only grows away from the marker
    edge = { side: above ? 'bottom' : 'top', y: above ? top + pr.height : top }
  } else {
    const budget =
      edge.side === 'bottom' ? edge.y - m.viewportMargin : win.innerHeight - m.viewportMargin - edge.y
    const body = el.querySelector<HTMLElement>(`.${ANNOT_TIP_CLASS.body}`)
    const chrome = Math.max(0, pr.height - (body?.clientHeight ?? pr.height))
    // Fixed edge + height cap: overflow scrolls internally, never crosses this edge
    el.style.setProperty('--annot-tip-max-h', `${Math.max(96, budget - chrome)}px`)
    pr = el.getBoundingClientRect()
    above = edge.side === 'bottom'
    top = above ? edge.y - pr.height : edge.y
    // Extreme case (header + footer taller than available height): shrink the body once more, so the bottom edge doesn't drop down
    for (let i = 0; i < 3 && top < m.viewportMargin; i += 1) {
      const cur = Number.parseFloat(el.style.getPropertyValue('--annot-tip-max-h')) || 0
      el.style.setProperty('--annot-tip-max-h', `${Math.max(72, cur - (m.viewportMargin - top))}px`)
      pr = el.getBoundingClientRect()
      top = edge.y - pr.height
    }
    top = Math.max(m.viewportMargin, top)
  }

  let left = center - pr.width / 2
  left = Math.max(m.viewportMargin, Math.min(left, win.innerWidth - pr.width - m.viewportMargin))

  el.style.left = `${left}px`
  el.style.top = `${top}px`
  const arrowX = Math.max(m.arrowMinInset, Math.min(center - left, pr.width - m.arrowMinInset))
  tip.style.left = `${left + arrowX}px`
  tip.style.top = above ? `${top + pr.height - 1}px` : `${top - m.arrowInset}px`
  tip.dataset.dir = above ? 'down' : 'up'
}

function cssEscape(s: string): string {
  const g = globalThis as { CSS?: { escape?: (v: string) => string } }
  if (g.CSS?.escape) return g.CSS.escape(s)
  return s.replace(/["\\]/g, '\\$&')
}

/** Refresh popup content after the annotation changes (length, gloss list, primary gloss may all change) */
export function refreshAnnotationPopup(): void {
  if (!popup || popup.style.display === 'none' || !currentId) return
  // The level-3 edit page holds a draft; don't repaint it away with an external update
  if (editingId || level === 3) return
  let target = currentTarget
  if (!target?.isConnected && currentRoot) {
    const spans = Array.from(
      currentRoot.querySelectorAll<HTMLElement>(`.moji-anno[data-anno-id="${cssEscape(currentId)}"]`),
    )
    target =
      spans.find((el) => (el.dataset.annoGlobal === '1') === currentFallback) ?? spans[0] ?? null
    currentTarget = target
    if (target) currentFallback = target.dataset.annoGlobal === '1'
  }
  if (!target?.isConnected) {
    hidePopup()
    return
  }
  renderContent()
  const win = popup.ownerDocument.defaultView
  if (win) placePopup(popup, arrow as HTMLDivElement, win)
}

/* ---------- Interaction ---------- */

function glossIdOf(el: Element): string {
  return el.closest<HTMLElement>('[data-gloss]')?.dataset.gloss ?? ''
}

function pinPopup(): void {
  pinned = true
  cancelHide()
  cancelRemove()
}

/** Click outside the popup and body markers: close (including pinned) */
function onDocumentDown(e: Event): void {
  if (!popup || popup.style.display === 'none' || !currentId) return
  const el = e.target as Element | null
  if (!el || popup.contains(el) || el.closest?.('.moji-anno')) return
  hidePopup()
}

function commitDraft(): boolean {
  if (level !== 3 || !currentId) return false
  const body = popup?.querySelector<HTMLTextAreaElement>('.moji-tip-draft')?.value.trim() ?? ''
  if (!body) return false
  if (editingId) actions.updateGloss?.(currentId, editingId, body)
  else actions.addGloss?.(currentId, body)
  return true
}

/** Level-3 save: write back then return to level-2; closing on blank click goes through commitDraft, no repaint */
function saveDraft(): void {
  if (!commitDraft()) return
  editingId = null
  level = 2
  renderContent()
  relayoutPopup()
  scheduleRefresh()
}

function onPopupClick(e: Event): void {
  const el = e.target as Element | null
  if (!el) return
  // Second confirmation only applies to "click unmark once more"; clicking elsewhere reverts to the plain button
  if (unmarkPending && !el.closest('[data-tip-act="unmark"]')) unmarkPending = false

  // Level-1 clicking a gloss: local switches current gloss, global switches primary gloss (the two states change their own)
  const pick = el.closest<HTMLElement>('[data-gloss-pick]')
  if (pick) {
    const glossId = pick.dataset.glossPick ?? ''
    const anno = currentAnnotation()
    if (!glossId || !anno) return
    // A global marker's fallback spot: whichever gloss is clicked changes the "primary gloss";
    // its own originally marked spot and all local markers change the "current gloss" here
    if (anno.global === true && currentFallback) (actions.setFirst ?? actions.setPrimary)?.(currentId, glossId)
    else actions.setPrimary?.(currentId, glossId)
    scheduleRefresh()
    return
  }

  const glossBtn = el.closest<HTMLElement>('[data-gloss-act]')
  if (glossBtn && !(glossBtn as HTMLButtonElement).disabled) {
    const act = glossBtn.dataset.glossAct ?? ''
    const glossId = glossIdOf(glossBtn)
    if (!glossId) return
    if (act === 'edit') {
      editingId = glossId
      level = 3
      renderContent()
      relayoutPopup()
      popup?.querySelector<HTMLTextAreaElement>('.moji-tip-draft')?.focus()
      return
    }
    if (act === 'first') {
      actions.setFirst?.(currentId, glossId)
      scheduleRefresh()
      return
    }
    if (act === 'del') {
      actions.deleteGloss?.(currentId, glossId)
      scheduleRefresh()
      return
    }
  }

  const tipAct = el.closest<HTMLElement>('[data-tip-act]')
  if (!tipAct) return
  const act = tipAct.dataset.tipAct
  if (act === 'manage') {
    level = 2
    renderContent()
    relayoutPopup()
    return
  }
  if (act === 'ask') {
    const id = currentId
    const anno = currentAnnotation()
    const glossId = anno ? shownIdOf(anno) : ''
    if (!glossId) return
    const r = tipAct.getBoundingClientRect()
    const at = { x: r.left, y: r.bottom }
    hidePopup()
    actions.followUp?.(id, glossId, at)
    return
  }
  if (act === 'manual') {
    editingId = null
    level = 3
    renderContent()
    relayoutPopup()
    popup?.querySelector<HTMLTextAreaElement>('.moji-tip-draft')?.focus()
    return
  }
  if (act === 'save') {
    saveDraft()
    return
  }
  if (act === 'cancel') {
    editingId = null
    level = 2
    renderContent()
    relayoutPopup()
    return
  }
  if (act === 'back') {
    if (level === 3) {
      editingId = null
      level = 2
    } else {
      level = 1
    }
    renderContent()
    relayoutPopup()
    return
  }
  if (act === 'ai') {
    if (busy || !actions.generateGloss) return
    busy = true
    renderContent()
    void actions
      .generateGloss(currentId)
      .catch(() => {})
      .finally(() => {
        busy = false
        scheduleRefresh()
      })
    return
  }
  if (act === 'unmark') {
    const id = currentId
    const anno = currentAnnotation()
    const hasBody = anno ? glossesOf(anno).some((g) => g.body.trim()) : false
    // No gloss: unmark directly; with glosses: the button turns in place into "confirm unmark", a second click really deletes
    if (hasBody && !unmarkPending) {
      unmarkPending = true
      renderContent()
      relayoutPopup()
      return
    }
    hidePopup()
    actions.unmark?.(id)
  }
}

function onPopupChange(e: Event): void {
  const el = e.target as Element | null
  if (!el?.matches?.('[data-tip-act="global"]')) return
  const checked = (el as HTMLInputElement).checked
  const id = currentId
  // Global toggle swaps the anchor and re-lays the whole text; the popup stays put and follows the new anchor after refresh
  actions.toggleGlobal?.(id, checked)
  scheduleRefresh()
}

function onPopupKeyDown(e: Event): void {
  const ke = e as KeyboardEvent
  if (ke.key === 'Escape') {
    if (level === 3) {
      // Level-3 Esc returns to the list without saving; blank-click closing saves automatically
      editingId = null
      level = 2
      renderContent()
      relayoutPopup()
      ke.preventDefault()
      ke.stopPropagation()
      return
    }
    if (level === 2) {
      level = 1
      renderContent()
      ke.preventDefault()
      ke.stopPropagation()
      return
    }
    hidePopup()
    return
  }
  // Multi-line input: Enter breaks the line; Ctrl / Cmd + Enter saves
  if (ke.key === 'Enter' && (ke.ctrlKey || ke.metaKey) && !ke.isComposing) {
    const el = ke.target as Element | null
    if (el?.matches?.('.moji-tip-draft')) {
      ke.preventDefault()
      saveDraft()
    }
  }
}

/** After an action, wait for React to write the new annotation into the store, then refresh popup content */
function scheduleRefresh(): void {
  window.setTimeout(() => refreshAnnotationPopup(), 30)
}

function cancelHide(): void {
  if (hideTimer !== null) {
    window.clearTimeout(hideTimer)
    hideTimer = null
  }
}

/** Undo the "hide after exit animation finishes" arrangement; must be called when the popup reappears */
function cancelRemove(): void {
  if (removeTimer !== null) {
    window.clearTimeout(removeTimer)
    removeTimer = null
  }
}

function scheduleHide(): void {
  if (pinned) return
  // Scroll just happened: the mouseout comes from the page moving out from under the cursor, not a real leave
  if (Date.now() - lastScrollAt < 240) return
  cancelHide()
  hideTimer = window.setTimeout(() => hidePopup(), 320)
}

function hidePopup(): void {
  // Closing while still on the level-3 edit page (blank click / scrolled out of viewport): save the draft first, don't lose it
  if (level === 3) commitDraft()
  cancelHide()
  cancelRemove()
  editingId = null
  busy = false
  level = 1
  pinned = false
  edge = null
  if (!popup || popup.style.display === 'none') {
    currentId = ''
    currentTarget = null
    currentFallback = false
    unmarkPending = false
    return
  }
  popup.classList.remove('moji-in-soft')
  popup.classList.add('moji-out')
  arrow?.classList.remove('moji-fade-in')
  arrow?.classList.add('moji-fade-out')
  removeTimer = window.setTimeout(() => {
    removeTimer = null
    if (popup) popup.style.display = 'none'
    if (arrow) arrow.style.display = 'none'
  }, 120)
  currentId = ''
  currentTarget = null
  currentFallback = false
  unmarkPending = false
  lastRect = null
}

/** External call: show one marker's popup explicitly; level=2 goes straight to level-2 */
export function showAnnotationPopup(target: HTMLElement, openLevel: 1 | 2 = 1): void {
  showPopup(target, undefined, openLevel)
}

/** External call: collapse the current marker popup */
export function hideAnnotationPopup(): void {
  hidePopup()
}

function insidePopup(node: EventTarget | null): boolean {
  const n = node as Node | null
  return !!popup && !!n && n.nodeType >= 1 && popup.contains(n)
}

/** Replace the popup's action callbacks; a fresh copy after each render, so the popup always holds the latest closure */
export function setAnnotationActions(next?: AnnotationActions): void {
  actions = next ?? {}
}

/**
 * Full apply: used when the body was just rebuilt (wrap piece by piece after clearing). After
 * that, further annotation changes go through syncAnnotations.
 */
export function hydrateAnnotations(
  root: HTMLElement,
  annotations: Annotation[],
  annotationActions?: AnnotationActions,
  source?: string,
): () => void {
  actions = annotationActions ?? {}
  /** One id marked once; old data uses legacy key. Never dedupe by term. */
  const used = new Set<string>()
  for (const a of renderOrder(annotations)) {
    const key = annotationDomKey(a)
    if (used.has(key)) continue
    if (applyAnnotation(root, a, source)) used.add(key)
  }

  const win = root.ownerDocument.defaultView
  if (!win) return () => {}

  const onOver = (e: Event) => {
    const el = (e.target as Element | null)?.closest?.('.moji-anno')
    if (el instanceof win.HTMLElement && root.contains(el)) showPopup(el, root)
  }
  const onOut = (e: Event) => {
    const from = (e.target as Element | null)?.closest?.('.moji-anno')
    if (!from) return
    // Moving into the popup (buttons / inputs) doesn't count as leaving
    if (insidePopup((e as MouseEvent).relatedTarget)) return
    scheduleHide()
  }
  root.addEventListener('mouseover', onOver)
  root.addEventListener('mouseout', onOut)
  // When the body scrolls, the popup follows the marker and doesn't auto-collapse (otherwise a
  // scroll and the gloss is gone); the popup scrolling itself (e.g. inside body area / editor)
  // doesn't count.
  const onScroll = (e: Event) => {
    if (!popup || !currentId || popup.style.display === 'none') return
    if (insidePopup(e.target)) return
    // Scrolling the body: cancel any already-scheduled collapse, and record the time
    lastScrollAt = Date.now()
    cancelHide()
    const el = currentTarget
    if (!el?.isConnected) {
      hidePopup()
      return
    }
    // Marker scrolled out of viewport: collapse if not pinned; if pinned, keep showing it at the viewport edge
    const before = lastRect
    const r = el.getBoundingClientRect()
    if (edge && before) edge.y += r.top - before.top
    if (!pinned && (r.bottom < 0 || r.top > win.innerHeight)) {
      hidePopup()
      return
    }
    relayoutPopup()
  }
  win.addEventListener('scroll', onScroll, true)
  return () => {
    root.removeEventListener('mouseover', onOver)
    root.removeEventListener('mouseout', onOut)
    win.removeEventListener('scroll', onScroll, true)
    hidePopup()
    actions = {}
  }
}
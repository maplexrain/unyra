import React, { memo, useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeftToLine, ArrowRightToLine, GripVertical, Square, StickyNote, TextWrap, Trash2 } from 'lucide-react'
import type { DocNotepadItem } from '../../../learn/types'
import { DOC_TW_CLASS } from '../../../lib/docTailwind'
import { DOC_CONTENT_MOUNTED } from '../../../lib/docRenderEvents'
import { t } from '../../../i18n'

/** Patches for shape / float side / width; the width commits at drag end (during drag it mutates the DOM directly, not React) */
export type NotepadPatch = Partial<Pick<DocNotepadItem, 'mode' | 'float' | 'width'>>

/** Inline shape lands only in the text container: floating a card inside a fenced block, table, or list shell makes no sense */
const INLINE_BLOCK_TAGS = new Set(['P', 'BLOCKQUOTE', 'LI', 'DD', 'DT'])
const INLINE_MIN_WIDTH = 160
const INLINE_DEFAULT_WIDTH = 240

interface NotepadRowProps {
  item: DocNotepadItem
  onUpdate: (id: string, content: string) => void
  onDelete: (id: string) => void
  onPatch: (id: string, patch: NotepadPatch) => void
  onDragStart?: (e: DragEvent<HTMLDivElement>, id: string) => void
}

export const DocNotepadRow = memo(function DocNotepadRow({
  item,
  onUpdate,
  onDelete,
  onPatch,
  onDragStart,
}: NotepadRowProps) {
  const [content, setContent] = useState(item.content)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const latestContentRef = useRef(item.content)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const resizeRef = useRef<{ startX: number; startW: number; maxW: number } | null>(null)

  const inline = item.mode === 'inline'
  const floatSide = item.float === 'right' ? 'right' : 'left'

  // In inline shape the card is portaled into the float shell; the shell is this card's width carrier
  const wrapperEl = () => rootRef.current?.parentElement ?? null

  // When external content changes (e.g. restored from another client or history; update only when out of sync)
  useEffect(() => {
    if (item.content !== latestContentRef.current) {
      latestContentRef.current = item.content
      setContent(item.content)
    }
  }, [item.content])

  // Persist the latest text to the parent immediately
  const flushChange = useCallback(
    (text: string) => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      latestContentRef.current = text
      onUpdate(item.id, text)
    },
    [item.id, onUpdate],
  )

  // On unmount, save any uncommitted changes immediately
  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
        onUpdate(item.id, latestContentRef.current)
      }
    }
  }, [item.id, onUpdate])

  // Auto-resize height to content
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.max(el.scrollHeight, 36)}px`
  }, [content])

  // Local responsive input: smooth 60fps typing, debounce 300ms before writing to disk
  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const next = e.target.value
    latestContentRef.current = next
    setContent(next)
    if (timerRef.current) {
      clearTimeout(timerRef.current)
    }
    timerRef.current = setTimeout(() => {
      flushChange(next)
    }, 300)
  }

  const handleBlur = () => {
    flushChange(latestContentRef.current)
  }

  /*
   * Inline width stretch: during drag, mutate the float shell's width directly (bypassing React,
   * zero re-layout overhead); on release, commit the final value to the node via patch. For a
   * left-floated card the handle is on the right edge (drag right to widen); for a right-floated
   * card the handle is on the left edge (drag left to widen), so dx flips sign by float side.
   */
  const handleResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    const wrap = wrapperEl()
    if (!wrap) return
    e.preventDefault()
    const hostW = wrap.parentElement?.clientWidth ?? 0
    resizeRef.current = {
      startX: e.clientX,
      startW: wrap.offsetWidth,
      maxW: Math.max(INLINE_MIN_WIDTH + 40, hostW - 80),
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const handleResizeMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = resizeRef.current
    const wrap = wrapperEl()
    if (!st || !wrap) return
    const dx = (e.clientX - st.startX) * (floatSide === 'right' ? -1 : 1)
    const w = Math.min(st.maxW, Math.max(INLINE_MIN_WIDTH, Math.round(st.startW + dx)))
    wrap.style.width = `${w}px`
  }

  const handleResizeEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!resizeRef.current) return
    resizeRef.current = null
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* Ignore when the pointer has already been released */
    }
    const wrap = wrapperEl()
    if (wrap) onPatch(item.id, { width: Math.round(wrap.offsetWidth) })
  }

  return (
    <div
      data-notepad-id={item.id}
      ref={rootRef}
      className={
        inline
          ? 'group relative w-full bg-ink/[0.06] px-3 py-2 shadow-sm transition-colors hover:bg-ink/[0.09]'
          : 'group relative my-2 rounded-none border-0 bg-ink/[0.04] px-3 py-2 transition-colors hover:bg-ink/[0.07]'
      }
    >
      {inline && (
        <div
          onPointerDown={handleResizeStart}
          onPointerMove={handleResizeMove}
          onPointerUp={handleResizeEnd}
          onPointerCancel={handleResizeEnd}
          title={t('Drag to resize')}
          className={
            'absolute bottom-2 top-2 z-10 w-1.5 cursor-ew-resize rounded-full bg-seal/70 opacity-0 transition-opacity group-hover:opacity-70 ' +
            (floatSide === 'right' ? 'left-0' : 'right-0')
          }
        />
      )}

      <div className="mb-1 flex items-center gap-1.5 select-none">
        {/* Drag handle: block mode moves the block slot, inline mode moves the host paragraph */}
        <div
          draggable
          onDragStart={(e) => onDragStart?.(e, item.id)}
          className="flex h-5 w-5 cursor-grab items-center justify-center text-ink-faint transition hover:text-ink active:cursor-grabbing"
          title={inline ? t('Drag to move to another paragraph') : t('Drag to change note anchor position')}
        >
          <GripVertical size={13} />
        </div>

        <StickyNote size={13} className="shrink-0 text-ink-soft/70" />
        {/* The inline card is narrow, so the title saves words: icon and buttons already show the identity */}
        {!inline && <span className="text-[11px] font-medium text-ink-soft">{t('Inline notes')}</span>}

        {/* Block ⇄ inline mode toggle */}
        <button
          type="button"
          onClick={() => onPatch(item.id, { mode: inline ? 'block' : 'inline' })}
          title={inline ? t('Switch to block (own line)') : t('Switch to inline (text wrap)')}
          className="flex h-5 w-5 items-center justify-center text-ink-faint opacity-60 transition hover:text-ink hover:opacity-100"
        >
          {inline ? <Square size={12} /> : <TextWrap size={12} />}
        </button>

        {/* Float-side toggle for inline mode */}
        {inline && (
          <button
            type="button"
            onClick={() => onPatch(item.id, { float: floatSide === 'right' ? 'left' : 'right' })}
            title={floatSide === 'right' ? t('Float left') : t('Float right')}
            className="flex h-5 w-5 items-center justify-center text-ink-faint opacity-60 transition hover:text-ink hover:opacity-100"
          >
            {floatSide === 'right' ? <ArrowLeftToLine size={12} /> : <ArrowRightToLine size={12} />}
          </button>
        )}

        <button
          type="button"
          onClick={() => onDelete(item.id)}
          title={t('Delete this note')}
          className="ml-auto flex h-5 w-5 items-center justify-center text-ink-faint opacity-50 transition hover:text-red-500 hover:opacity-100"
        >
          <Trash2 size={12} />
        </button>
      </div>

      <textarea
        ref={textareaRef}
        rows={1}
        value={content}
        onChange={handleChange}
        onBlur={handleBlur}
        placeholder={t('Write inline notes here with live editing; stored independently on the node…')}
        className="w-full resize-none bg-transparent px-0 text-[12.5px] leading-relaxed text-ink placeholder:text-ink-faint/40 focus:outline-hidden"
      />
    </div>
  )
})

interface DocNotepadLayerProps {
  containerRef: React.RefObject<HTMLDivElement | null>
  notepads: DocNotepadItem[]
  onUpdateNotepad: (id: string, content: string) => void
  onDeleteNotepad: (id: string) => void
  onMoveNotepad: (id: string, targetBlockIndex: number) => void
  onPatchNotepad: (id: string, patch: NotepadPatch) => void
}

/** Helper: get the real document content container */
function getDocContainer(body: HTMLElement): HTMLElement {
  return (body.querySelector(`.${DOC_TW_CLASS}`) as HTMLElement) ||
    (body.querySelector('.markdown-body') as HTMLElement) ||
    body
}

const DROP_INDICATOR_ATTR = 'data-notepad-drop-indicator'

/** Get or create the live drop indicator placeholder for dragging */
function getOrCreateDropIndicator(container: HTMLElement): HTMLElement {
  let el = container.querySelector(`[${DROP_INDICATOR_ATTR}]`) as HTMLElement | null
  if (!el) {
    el = document.createElement('div')
    el.setAttribute(DROP_INDICATOR_ATTR, 'true')
    el.className = 'notepad-drop-indicator my-1 h-[2px] w-full rounded-full bg-seal/80 shadow-2xs transition-all pointer-events-none'
  }
  return el
}

/** Remove the drag drop indicator placeholder */
function removeDropIndicator(container: HTMLElement) {
  const el = container.querySelector(`[${DROP_INDICATOR_ATTR}]`)
  if (el) el.remove()
}

/** Filter out the body's real block-level children */
function getDocBlockChildren(container: HTMLElement): HTMLElement[] {
  return Array.from(container.children).filter(
    (el) =>
      !el.hasAttribute('data-doc-notepad-slot') &&
      !el.classList.contains('block-notepad-slot') &&
      !el.hasAttribute(DROP_INDICATOR_ATTR),
  ) as HTMLElement[]
}

/**
 * Resolve the host block for inline mode: blockIndex aligns to the text container; when that fails
 * (fence / table shell etc.) fall back to null and use the block slot.
 * blockIndex means 'insert after which block'; inline mode takes that aligned block as the host.
 */
function resolveInlineHost(item: DocNotepadItem, children: HTMLElement[]): HTMLElement | null {
  if (item.mode !== 'inline' || children.length === 0) return null
  const anchor = children[Math.max(0, Math.min(item.blockIndex, children.length - 1))]
  return anchor && INLINE_BLOCK_TAGS.has(anchor.tagName) ? anchor : null
}

/** Strip the 'inline host' marks off an element (both the class and the flow-root display were added here, so remove them cleanly) */
function unmarkInlineHost(el: Element): void {
  el.classList.remove('doc-notepad-inline-host')
  ;(el as HTMLElement).style.display = ''
}

/**
 * Mount the node's notepad list into the teaching document DOM:
 * block notepads insert into the slot at the matching blockIndex; inline notepads land as a float
 * shell inside the host block, with the body wrapping around.
 */
export function DocNotepadLayer({
  containerRef,
  notepads,
  onUpdateNotepad,
  onDeleteNotepad,
  onMoveNotepad,
  onPatchNotepad,
}: DocNotepadLayerProps) {
  const [slots, setSlots] = useState<{ id: string; element: HTMLElement }[]>([])
  /** Body fragment remount does not replace the notepads array, but when the block count changes, slots are re-located by block position */
  const [layoutVersion, setLayoutVersion] = useState(0)
  const draggedIdRef = useRef<string | null>(null)
  /** Whether the dragged notepad is inline: drop indicator and drop semantics both branch on it during the drag */
  const draggedInlineRef = useRef(false)
  const hintedBlockRef = useRef<HTMLElement | null>(null)

  // Compute the structural fingerprint (slots re-layout only when block position / mode / float side changes; input content and dragged width do not trigger it)
  const layoutFingerprint = useMemo(
    () => notepads.map((n) => `${n.id}:${n.blockIndex}:${n.mode ?? 'block'}:${n.float ?? 'left'}`).join('|'),
    [notepads],
  )

  // Body fragment remount: re-locate slots after more blocks appear, otherwise later notepads never find a host
  useEffect(() => {
    const body = containerRef.current
    if (!body) return
    const sync = () => setLayoutVersion((v) => v + 1)
    body.addEventListener(DOC_CONTENT_MOUNTED, sync)
    return () => body.removeEventListener(DOC_CONTENT_MOUNTED, sync)
  }, [containerRef])

  // Scan the rendered content and mount slots (block) or float shells (inline) at the matching positions
  useEffect(() => {
    const body = containerRef.current
    if (!body) return

    const docContainer = getDocContainer(body)
    const existingSlots = new Map<string, HTMLElement>()
    docContainer.querySelectorAll<HTMLElement>('[data-doc-notepad-slot]').forEach((el) => {
      const id = el.getAttribute('data-doc-notepad-slot')
      if (id) existingSlots.set(id, el)
    })
    const existingFloats = new Map<string, HTMLElement>()
    docContainer.querySelectorAll<HTMLElement>('[data-doc-notepad-float]').forEach((el) => {
      const id = el.getAttribute('data-doc-notepad-float')
      if (id) existingFloats.set(id, el)
    })

    const activeIds = new Set(notepads.map((n) => n.id))
    existingSlots.forEach((el, id) => {
      if (!activeIds.has(id)) el.remove()
    })
    existingFloats.forEach((el, id) => {
      if (!activeIds.has(id)) el.remove()
    })
    // Strip all inline-host marks, then re-attach per this round's ownership (no residue after mode / anchor switch)
    docContainer.querySelectorAll('.doc-notepad-inline-host').forEach(unmarkInlineHost)

    const children = getDocBlockChildren(docContainer)
    const newSlots: { id: string; element: HTMLElement }[] = []

    notepads.forEach((item) => {
      const inlineHost = resolveInlineHost(item, children)

      if (inlineHost) {
        // Switched to inline mode: collect the leftover old block slot
        existingSlots.get(item.id)?.remove()
        existingSlots.delete(item.id)

        let wrap = existingFloats.get(item.id)
        if (!wrap) {
          wrap = document.createElement('div')
          wrap.setAttribute('data-doc-notepad-float', item.id)
          wrap.className = 'doc-notepad-float'
          existingFloats.set(item.id, wrap)
        }
        wrap.style.float = item.float === 'right' ? 'right' : 'left'
        // Leave breathing room on the text side, and a gap at the bottom so the next block does not stick to the card bottom
        wrap.style.margin = item.float === 'right' ? '0 0 6px 10px' : '0 10px 6px 0'
        wrap.style.width = `${Math.round(item.width ?? INLINE_DEFAULT_WIDTH)}px`
        // flow-root frames the float shell inside the host block: body wraps within the block, and however tall the card, it will not press on later content
        inlineHost.classList.add('doc-notepad-inline-host')
        inlineHost.style.display = 'flow-root'
        if (wrap.parentElement !== inlineHost) {
          wrap.remove()
          inlineHost.insertBefore(wrap, inlineHost.firstChild)
        }
        newSlots.push({ id: item.id, element: wrap })
        return
      }

      // Switched to block mode (or already there): collect the leftover old inline float shell
      existingFloats.get(item.id)?.remove()
      existingFloats.delete(item.id)

      let slot = existingSlots.get(item.id)
      if (!slot) {
        slot = document.createElement('div')
        slot.setAttribute('data-doc-notepad-slot', item.id)
        slot.className = 'block-notepad-slot my-1'
      }

      // Determine the mount position from blockIndex
      if (item.blockIndex < 0 || children.length === 0) {
        if (docContainer.firstChild !== slot) {
          docContainer.insertBefore(slot, docContainer.firstChild)
        }
      } else {
        const targetChild = children[Math.min(item.blockIndex, children.length - 1)]
        if (targetChild && targetChild.nextSibling !== slot) {
          docContainer.insertBefore(slot, targetChild.nextSibling)
        } else if (!targetChild && slot.parentElement !== docContainer) {
          docContainer.appendChild(slot)
        }
      }

      newSlots.push({ id: item.id, element: slot })
    })

    setSlots(newSlots)

    return () => {
      // On unmount, clean up all slots and float shells; the host marks must be removed too
      docContainer.querySelectorAll('[data-doc-notepad-slot],[data-doc-notepad-float]').forEach((el) => el.remove())
      docContainer.querySelectorAll('.doc-notepad-inline-host').forEach(unmarkInlineHost)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef, layoutFingerprint, layoutVersion])

  // External sync of inline notepad width (e.g. undo / changes from another side): the fingerprint excludes width, so here the float shell is aligned by value
  useEffect(() => {
    const body = containerRef.current
    if (!body) return
    const docContainer = getDocContainer(body)
    for (const n of notepads) {
      if (n.mode !== 'inline' || n.width === undefined) continue
      const wrap = docContainer.querySelector<HTMLElement>(`[data-doc-notepad-float="${n.id}"]`)
      if (!wrap) continue
      const w = `${Math.round(n.width)}px`
      if (wrap.style.width !== w) wrap.style.width = w
    }
  }, [containerRef, notepads])

  // Attach drag-and-drop listeners to each body block: block drags show an inter-block drop line; inline drags highlight the host block and swap host on release
  useEffect(() => {
    const body = containerRef.current
    if (!body) return
    const docContainer = getDocContainer(body)

    const calculateTargetIndex = (e: globalThis.DragEvent): number => {
      const children = getDocBlockChildren(docContainer)
      if (children.length === 0) return -1
      for (let i = 0; i < children.length; i++) {
        const rect = children[i].getBoundingClientRect()
        const midY = rect.top + rect.height / 2
        if (i === 0 && e.clientY < midY) {
          return -1
        }
        if (e.clientY <= rect.bottom) {
          return e.clientY < midY ? i - 1 : i
        }
      }
      return children.length - 1
    }

    // Inline drag: work out which block the pointer is over (no top/bottom half split; the block itself is the drop target)
    const calculateHoveredIndex = (e: globalThis.DragEvent): number => {
      const children = getDocBlockChildren(docContainer)
      for (let i = 0; i < children.length; i++) {
        const rect = children[i].getBoundingClientRect()
        if (e.clientY <= rect.bottom) return i
      }
      return children.length - 1
    }

    // Inline drop highlight: outline goes straight to inline styles, className is untouched (markdown block classes must not change)
    const clearInlineHint = () => {
      const el = hintedBlockRef.current
      if (el) {
        el.style.outline = ''
        el.style.outlineOffset = ''
        hintedBlockRef.current = null
      }
    }
    const hintInlineTarget = (el: HTMLElement | null) => {
      if (hintedBlockRef.current === el) return
      clearInlineHint()
      if (!el) return
      el.style.outline = '2px solid color-mix(in srgb, var(--color-seal) 70%, transparent)'
      el.style.outlineOffset = '-2px'
      hintedBlockRef.current = el
    }

    // An inline drop target must still be a text container; otherwise it is rejected (no hint, drop does not apply)
    const inlineDropTarget = (e: globalThis.DragEvent): HTMLElement | null => {
      const children = getDocBlockChildren(docContainer)
      const el = children[calculateHoveredIndex(e)]
      return el && INLINE_BLOCK_TAGS.has(el.tagName) ? el : null
    }

    const handleDragOver = (e: globalThis.DragEvent) => {
      if (!draggedIdRef.current) return

      if (draggedInlineRef.current) {
        const target = inlineDropTarget(e)
        if (!target) return
        e.preventDefault()
        e.dataTransfer!.dropEffect = 'move'
        hintInlineTarget(target)
        return
      }

      e.preventDefault()
      e.dataTransfer!.dropEffect = 'move'

      const targetIndex = calculateTargetIndex(e)
      const children = getDocBlockChildren(docContainer)
      const indicator = getOrCreateDropIndicator(docContainer)

      if (targetIndex < 0 || children.length === 0) {
        if (docContainer.firstChild !== indicator) {
          docContainer.insertBefore(indicator, docContainer.firstChild)
        }
      } else {
        const targetChild = children[Math.min(targetIndex, children.length - 1)]
        if (targetChild && targetChild.nextSibling !== indicator) {
          docContainer.insertBefore(indicator, targetChild.nextSibling)
        }
      }
    }

    const handleDragLeave = (e: globalThis.DragEvent) => {
      // Remove the placeholder line and drop highlight when leaving the container boundary
      if (!body.contains(e.relatedTarget as Node)) {
        removeDropIndicator(docContainer)
        clearInlineHint()
      }
    }

    const handleDrop = (e: globalThis.DragEvent) => {
      const draggedId = draggedIdRef.current
      const wasInline = draggedInlineRef.current
      removeDropIndicator(docContainer)
      clearInlineHint()
      if (!draggedId) return
      e.preventDefault()

      if (wasInline) {
        // Inline drop: whichever block is hovered becomes the host (invalid containers were already blocked in dragover; this double-checks here)
        const children = getDocBlockChildren(docContainer)
        const idx = calculateHoveredIndex(e)
        const el = children[idx]
        if (el && INLINE_BLOCK_TAGS.has(el.tagName)) {
          onMoveNotepad(draggedId, idx)
        }
      } else {
        const targetIndex = calculateTargetIndex(e)
        onMoveNotepad(draggedId, targetIndex)
      }
      draggedIdRef.current = null
    }

    const handleDragEnd = () => {
      removeDropIndicator(docContainer)
      clearInlineHint()
      draggedIdRef.current = null
    }

    body.addEventListener('dragover', handleDragOver)
    body.addEventListener('dragleave', handleDragLeave)
    body.addEventListener('drop', handleDrop)
    window.addEventListener('dragend', handleDragEnd)

    return () => {
      body.removeEventListener('dragover', handleDragOver)
      body.removeEventListener('dragleave', handleDragLeave)
      body.removeEventListener('drop', handleDrop)
      window.removeEventListener('dragend', handleDragEnd)
      removeDropIndicator(docContainer)
      clearInlineHint()
    }
  }, [containerRef, onMoveNotepad])

  const handleDragStart = useCallback(
    (e: DragEvent<HTMLDivElement>, id: string) => {
      draggedIdRef.current = id
      draggedInlineRef.current = notepads.find((n) => n.id === id)?.mode === 'inline'
      e.dataTransfer.setData('text/plain', id)
      e.dataTransfer.effectAllowed = 'move'
    },
    [notepads],
  )

  return (
    <>
      {slots.map(({ id, element }) => {
        const item = notepads.find((n) => n.id === id)
        if (!item) return null
        return createPortal(
          <DocNotepadRow
            key={id}
            item={item}
            onUpdate={onUpdateNotepad}
            onDelete={onDeleteNotepad}
            onPatch={onPatchNotepad}
            onDragStart={handleDragStart}
          />,
          element,
        )
      })}
    </>
  )
}

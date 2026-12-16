/**
 * useShotCanvas.ts — screenshot canvas interaction mechanism (selection / annotation objects /
 * text editing / shortcuts / cursor). Responsibilities: handle canvas mouse interaction (drag
 * box selection, selection move/resize, annotation object draw/drag/resize, text editing),
 * keyboard shortcuts, dynamic cursor and right-click exit. State deps are injected through a
 * single deps object.
 */
import { useEffect, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { detectWindowUnderCursor } from './windowDetector'
import type { AnnotationObject, Rect, TextObject, ToolType } from './types'
import { computeCursor, getHitSelectionHandle, hitTestObject } from './shotGeometry'
import type { ShotObjectDragStart } from './shotGeometry'
import type { ShotHistoryState } from './useShotHistory'
import type { ShotSelectionState } from './useShotSelection'
import type { ShotLoupeState } from './useShotLoupe'

// Currently editing text or an arrow's tail text (original inline type from useState)
export interface ShotEditingTarget {
  id: string
  type: 'text' | 'arrowTail'
  x: number
  y: number
  text: string
}

/** Confirm action signature (matches handleConfirm in useShotExport) */
export type ShotConfirmFn = (targetRect?: Rect | null | ReactMouseEvent) => Promise<void> | void

export interface ShotCanvasDeps {
  /** Selection and window auto-snap state (useShotSelection) */
  sel: ShotSelectionState
  /** Annotation object edit history (useShotHistory) */
  history: ShotHistoryState
  /** Color-picker loupe state (useShotLoupe) */
  loupe: ShotLoupeState
  /** Offscreen original canvas: pixel source for window snap detection (useShotAssets) */
  offscreenCanvasRef: React.RefObject<HTMLCanvasElement | null>
  onClose: () => void
  /** Confirm (copy to clipboard) action, provided by useShotExport; the keyboard Enter calls via a late-binding mount point */
  onConfirm: ShotConfirmFn
}

export function useShotCanvas(deps: ShotCanvasDeps) {
  const { sel, history, loupe, offscreenCanvasRef, onClose, onConfirm } = deps
  const {
    selection, setSelection, isSelecting, setIsSelecting, isSelectingRef, dragStart, setDragStart,
    systemRects, hoveredWindowRect, setHoveredWindowRect, selectionResizeHandle, setSelectionResizeHandle,
    isMovingSelection, setIsMovingSelection, selectionMoveStart, setSelectionMoveStart,
  } = sel
  const { objects, setObjects, selectedObjectId, setSelectedObjectId } = history
  const { setMousePos, updateLoupe, copyCurrentColor, cycleColorMode } = loupe

  // Tool bar and annotation object system
  const [tool, setTool] = useState<ToolType>('none')
  const [activeColor, setActiveColor] = useState<string>('#ef4444')
  const [strokeWidth, setStrokeWidth] = useState<number>(3)

  const [draftObject, setDraftObject] = useState<AnnotationObject | null>(null)

  // Currently editing text or an arrow's tail text
  const [editingTarget, setEditingTarget] = useState<ShotEditingTarget | null>(null)

  // Object drag/resize interaction
  const [isDraggingObject, setIsDraggingObject] = useState(false)
  const [objectDragStart, setObjectDragStart] = useState<ShotObjectDragStart | null>(null)

  // Dynamically computed current cursor style
  const [currentCursor, setCurrentCursor] = useState<string>('crosshair')
  const textInputRef = useRef<HTMLInputElement>(null)

  // Late-binding mount point: confirm action (latest implementation read when keyboard Enter fires, same as the original closure behavior)
  const onConfirmRef = useRef(deps.onConfirm)
  onConfirmRef.current = onConfirm

  // When the text input box opens, auto-focus and select the text
  useEffect(() => {
    if (editingTarget) {
      requestAnimationFrame(() => {
        textInputRef.current?.focus()
        textInputRef.current?.select()
      })
    }
  }, [editingTarget])

  // Keyboard shortcut listener (arrow keys fine nudge, Shift switches format, Ctrl+C copies color, Delete deletes object, Ctrl+Z undo, Esc exits)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (editingTarget) {
        if (e.key === 'Escape') setEditingTarget(null)
        return
      }

      // Arrow keys fine-nudge cursor and selection by 1 pixel
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault()
        const step = e.shiftKey ? 10 : 1
        setMousePos((prev) => {
          let nx = prev.x < 0 ? window.innerWidth / 2 : prev.x
          let ny = prev.y < 0 ? window.innerHeight / 2 : prev.y
          if (e.key === 'ArrowUp') ny = Math.max(0, ny - step)
          if (e.key === 'ArrowDown') ny = Math.min(window.innerHeight - 1, ny + step)
          if (e.key === 'ArrowLeft') nx = Math.max(0, nx - step)
          if (e.key === 'ArrowRight') nx = Math.min(window.innerWidth - 1, nx + step)
          updateLoupe(nx, ny)
          return { x: nx, y: ny }
        })
        return
      }

      if (e.key === 'Shift') {
        e.preventDefault()
        cycleColorMode()
        return
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        e.preventDefault()
        copyCurrentColor()
        return
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedObjectId) {
          e.preventDefault()
          setObjects((prev) => prev.filter((o) => o.id !== selectedObjectId))
          setSelectedObjectId(null)
        }
        return
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        setObjects((prev) => prev.slice(0, -1))
        setSelectedObjectId(null)
        return
      }

      if (e.key === 'Escape') {
        e.preventDefault()
        if (selection) {
          setSelection(null)
          setObjects([])
          setTool('none')
          setSelectedObjectId(null)
          return
        }
        onClose()
        return
      }

      if (e.key === 'Enter' && selection) {
        e.preventDefault()
        void onConfirmRef.current()
        return
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
    // deps: setMousePos / setObjects / setSelectedObjectId / setSelection are stable setState functions; listed only to satisfy exhaustive-deps (behavior unchanged)
  }, [editingTarget, selectedObjectId, selection, setMousePos, setObjects, setSelectedObjectId, setSelection, copyCurrentColor, cycleColorMode, onClose, updateLoupe])

  // Mouse move
  const handleMouseMove = (e: React.MouseEvent) => {
    const clientX = e.clientX
    const clientY = e.clientY
    setMousePos({ x: clientX, y: clientY })
    updateLoupe(clientX, clientY)

    // Recompute the current cursor style live (clearly signaling the intended action: drag, resize handle, edit text)
    const cursor = computeCursor({
      clientX,
      clientY,
      isSelecting: isSelectingRef.current,
      isMovingSelection,
      selectionResizeHandle,
      isDraggingObject,
      objectDragStart,
      selection,
      tool,
      objects,
      selectedObjectId,
      hoveredWindowRect,
    })
    setCurrentCursor(cursor)

    // 1. Free drag-box in progress (high priority: refresh selection size on consecutive frames)
    if (isSelectingRef.current && dragStart) {
      const x = Math.min(dragStart.x, clientX)
      const y = Math.min(dragStart.y, clientY)
      const width = Math.abs(clientX - dragStart.x)
      const height = Math.abs(clientY - dragStart.y)
      setSelection({ x, y, width, height })
      return
    }

    // 2. Check whether the drag after press passed the 4px threshold, entering selection-box state
    if (dragStart && !selectionResizeHandle && !isMovingSelection && !isDraggingObject && !draftObject && tool === 'none') {
      const dist = Math.hypot(clientX - dragStart.x, clientY - dragStart.y)
      if (dist >= 4) {
        isSelectingRef.current = true
        setIsSelecting(true)
        setHoveredWindowRect(null)
        const x = Math.min(dragStart.x, clientX)
        const y = Math.min(dragStart.y, clientY)
        const width = Math.abs(clientX - dragStart.x)
        const height = Math.abs(clientY - dragStart.y)
        setSelection({ x, y, width, height })
        return
      }
    }

    // 3. No selection established and cursor not held: snap to the best candidate window in real time from the current cursor position
    if (!selection && !dragStart) {
      const detected = detectWindowUnderCursor(
        clientX,
        clientY,
        offscreenCanvasRef.current,
        systemRects,
        window.innerWidth,
        window.innerHeight,
      )
      setHoveredWindowRect(detected)
      return
    }

    // 4. Fine-tuning the selection border handles
    if (selectionResizeHandle && selection && dragStart) {
      const dx = clientX - dragStart.x
      const dy = clientY - dragStart.y
      const s = { ...selection }
      if (selectionResizeHandle.includes('w')) { s.x += dx; s.width -= dx }
      if (selectionResizeHandle.includes('e')) { s.width += dx }
      if (selectionResizeHandle.includes('n')) { s.y += dy; s.height -= dy }
      if (selectionResizeHandle.includes('s')) { s.height += dy }
      if (s.width > 10 && s.height > 10) {
        setSelection(s)
        setDragStart({ x: clientX, y: clientY })
      }
      return
    }

    // 5. Moving the selection as a whole
    if (isMovingSelection && selectionMoveStart) {
      const dx = clientX - selectionMoveStart.x
      const dy = clientY - selectionMoveStart.y
      const nextX = Math.max(0, Math.min(window.innerWidth - selectionMoveStart.orig.width, selectionMoveStart.orig.x + dx))
      const nextY = Math.max(0, Math.min(window.innerHeight - selectionMoveStart.orig.height, selectionMoveStart.orig.y + dy))
      setSelection({ ...selectionMoveStart.orig, x: nextX, y: nextY })
      return
    }

    // 6. Dragging / resizing an existing object
    if (isDraggingObject && objectDragStart) {
      const dx = clientX - objectDragStart.x
      const dy = clientY - objectDragStart.y
      const orig = objectDragStart.origObj

      setObjects((prev) =>
        prev.map((item) => {
          if (item.id !== orig.id) return item
          if (
            (item.type === 'rect' || item.type === 'circle' || item.type === 'mosaic') &&
            (orig.type === 'rect' || orig.type === 'circle' || orig.type === 'mosaic')
          ) {
            const h = objectDragStart.handle
            if (!h) {
              return { ...item, x: orig.x + dx, y: orig.y + dy }
            }
            const s = { ...item }
            if (h.includes('w')) { s.x = orig.x + dx; s.width = orig.width - dx }
            if (h.includes('e')) { s.width = orig.width + dx }
            if (h.includes('n')) { s.y = orig.y + dy; s.height = orig.height - dy }
            if (h.includes('s')) { s.height = orig.height + dy }
            return s
          }
          if (item.type === 'arrow' && orig.type === 'arrow') {
            if (objectDragStart.handle === 'p1') {
              return { ...item, x1: orig.x1 + dx, y1: orig.y1 + dy }
            }
            if (objectDragStart.handle === 'p2') {
              return { ...item, x2: orig.x2 + dx, y2: orig.y2 + dy }
            }
            return {
              ...item,
              x1: orig.x1 + dx,
              y1: orig.y1 + dy,
              x2: orig.x2 + dx,
              y2: orig.y2 + dy,
            }
          }
          if (item.type === 'text' && orig.type === 'text') {
            if (objectDragStart.handle === 'se') {
              const delta = (dx + dy) / 2
              const newFontSize = Math.round(Math.max(12, Math.min(80, orig.fontSize + delta * 0.4)))
              return { ...item, fontSize: newFontSize }
            }
            return { ...item, x: orig.x + dx, y: orig.y + dy }
          }
          return item
        }),
      )
      return
    }

    // 7. Drawing a new annotation draft
    if (tool !== 'none' && draftObject && selection) {
      const cx = Math.max(selection.x, Math.min(selection.x + selection.width, clientX))
      const cy = Math.max(selection.y, Math.min(selection.y + selection.height, clientY))

      if (draftObject.type === 'rect' || draftObject.type === 'circle' || draftObject.type === 'mosaic') {
        const x = Math.min(draftObject.x, cx)
        const y = Math.min(draftObject.y, cy)
        const width = Math.abs(cx - draftObject.x)
        const height = Math.abs(cy - draftObject.y)
        setDraftObject({ ...draftObject, x, y, width, height })
      } else if (draftObject.type === 'arrow') {
        setDraftObject({ ...draftObject, x2: cx, y2: cy })
      }
    }
  }

  // Mouse press
  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return
    const clientX = e.clientX
    const clientY = e.clientY

    if ((e.target as HTMLElement).closest('.screenshot-toolbar') || (e.target as HTMLElement).closest('.text-editor-box')) {
      return
    }

    // Clicking outside while editing text: commit the current text first, to avoid accidentally triggering a re-box or new object
    if (editingTarget) {
      handleCommitEditing()
      return
    }

    // 1. If a selection exists, first check whether an existing annotation object was hit to interact with
    if (selection) {
      const hit = hitTestObject(objects, selectedObjectId, clientX, clientY)
      if (hit) {
        setSelectedObjectId(hit.obj.id)
        if (hit.handle === 'tailText' && hit.obj.type === 'arrow') {
          // Double-click or click the arrow's tail text to edit
          setEditingTarget({
            id: hit.obj.id,
            type: 'arrowTail',
            x: hit.obj.x1,
            y: hit.obj.y1,
            text: hit.obj.text || '',
          })
          return
        }
        if (tool === 'text' && hit.obj.type === 'text') {
          // Clicking existing text while in text tool mode: enter text editing
          setEditingTarget({
            id: hit.obj.id,
            type: 'text',
            x: hit.obj.x,
            y: hit.obj.y,
            text: hit.obj.text,
          })
          return
        }
        // Allow dragging objects (including text objects) directly or resizing their handles (size)
        setIsDraggingObject(true)
        setObjectDragStart({
          x: clientX,
          y: clientY,
          handle: hit.handle === 'textBody' ? undefined : hit.handle,
          origObj: { ...hit.obj },
        })
        return
      }

      // 2. Check whether a selection handle was hit
      const selHandle = getHitSelectionHandle(clientX, clientY, selection)
      if (selHandle) {
        setSelectionResizeHandle(selHandle)
        setDragStart({ x: clientX, y: clientY })
        return
      }

      // 3. Inside the selection, create a new object by the current tool
      const inside =
        clientX >= selection.x &&
        clientX <= selection.x + selection.width &&
        clientY >= selection.y &&
        clientY <= selection.y + selection.height

      if (inside) {
        const id = `obj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`

        if (tool === 'text') {
          setEditingTarget({ id, type: 'text', x: clientX, y: clientY, text: '' })
          return
        }
        if (tool === 'rect') {
          setDraftObject({
            id,
            type: 'rect',
            x: clientX,
            y: clientY,
            width: 0,
            height: 0,
            color: activeColor,
            strokeWidth,
          })
          return
        }
        if (tool === 'circle') {
          setDraftObject({
            id,
            type: 'circle',
            x: clientX,
            y: clientY,
            width: 0,
            height: 0,
            color: activeColor,
            strokeWidth,
          })
          return
        }
        if (tool === 'arrow') {
          setDraftObject({
            id,
            type: 'arrow',
            x1: clientX,
            y1: clientY,
            x2: clientX,
            y2: clientY,
            color: activeColor,
            strokeWidth,
          })
          return
        }
        if (tool === 'mosaic') {
          setDraftObject({
            id,
            type: 'mosaic',
            x: clientX,
            y: clientY,
            width: 0,
            height: 0,
            blockSize: 10,
          })
          return
        }

        // With no drawing tool, a drag inside the selection triggers whole-movement
        if (tool === 'none') {
          setSelectedObjectId(null)
          setIsMovingSelection(true)
          setSelectionMoveStart({ x: clientX, y: clientY, orig: selection })
          return
        }
      }
    }

    // 4. Clicking outside the selection enters box-select / window-pick preparation state
    setSelectedObjectId(null)
    setDragStart({ x: clientX, y: clientY })
    isSelectingRef.current = false
    setIsSelecting(false)
    setObjects([])
    setTool('none')
    setEditingTarget(null)
    if (selection) {
      setSelection(null)
    }
  }

  // Mouse release
  const handleMouseUp = (e: React.MouseEvent) => {
    const clientX = e.clientX
    const clientY = e.clientY

    // 1. In free drag-box state: release the mouse to establish the selection
    if (isSelectingRef.current || isSelecting) {
      isSelectingRef.current = false
      setIsSelecting(false)
      setDragStart(null)
      if (selection && (selection.width < 10 || selection.height < 10)) {
        setSelection(null)
      }
      return
    }

    // 2. Single click snaps to the selected window: no drag (displacement < 4px) and a candidate window hit
    if (!selection && dragStart) {
      const dist = Math.hypot(clientX - dragStart.x, clientY - dragStart.y)
      if (dist < 4 && hoveredWindowRect) {
        setSelection(hoveredWindowRect)
        setHoveredWindowRect(null)
        setDragStart(null)
        isSelectingRef.current = false
        setIsSelecting(false)
        return
      }
    }

    setDragStart(null)

    if (selectionResizeHandle) {
      setSelectionResizeHandle(null)
    }

    if (isMovingSelection) {
      setIsMovingSelection(false)
      setSelectionMoveStart(null)
    }

    if (isDraggingObject) {
      setIsDraggingObject(false)
      setObjectDragStart(null)
    }

    // Confirm the newly drawn draft object
    if (draftObject) {
      if (draftObject.type === 'arrow') {
        const len = Math.hypot(draftObject.x2 - draftObject.x1, draftObject.y2 - draftObject.y1)
        if (len > 12) {
          setObjects((prev) => [...prev, draftObject])
          setSelectedObjectId(draftObject.id)
          // Main requirement: after an arrow is created, the connected text box pops up automatically at the non-arrow end (start x1, y1) and auto-focuses
          setEditingTarget({
            id: draftObject.id,
            type: 'arrowTail',
            x: draftObject.x1,
            y: draftObject.y1,
            text: '',
          })
        }
      } else if (
        (draftObject.type === 'rect' || draftObject.type === 'circle' || draftObject.type === 'mosaic') &&
        draftObject.width > 8 &&
        draftObject.height > 8
      ) {
        setObjects((prev) => [...prev, draftObject])
        setSelectedObjectId(draftObject.id)
      }
      setDraftObject(null)
    }
  }

  // Double-click event: quickly copy the screenshot to the clipboard and exit (copy window/fullscreen when nothing selected, copy the selection when selected)
  const handleDoubleClick = (e: React.MouseEvent) => {
    if (editingTarget) return

    const clientX = e.clientX
    const clientY = e.clientY

    // 1. After a selection is drawn: double-click inside the selection to quickly copy the screenshot to the clipboard and exit
    if (selection) {
      const inside =
        clientX >= selection.x &&
        clientX <= selection.x + selection.width &&
        clientY >= selection.y &&
        clientY <= selection.y + selection.height
      if (inside) {
        void onConfirm(selection)
        return
      }
      return
    }

    // 2. No selection after screenshot: double-click to quickly copy the screenshot (hovered candidate window or fullscreen frame) to the clipboard and exit
    const target = hoveredWindowRect || {
      x: 0,
      y: 0,
      width: window.innerWidth,
      height: window.innerHeight,
    }
    void onConfirm(target)
  }

  // Commit the text edit
  const handleCommitEditing = () => {
    if (!editingTarget) return
    const text = editingTarget.text.trim()

    if (editingTarget.type === 'arrowTail') {
      setObjects((prev) =>
        prev.map((item) => (item.id === editingTarget.id && item.type === 'arrow' ? { ...item, text } : item)),
      )
      setSelectedObjectId(editingTarget.id)
    } else if (editingTarget.type === 'text') {
      if (text) {
        setObjects((prev) => {
          const exists = prev.some((o) => o.id === editingTarget.id)
          if (exists) {
            return prev.map((o) => (o.id === editingTarget.id && o.type === 'text' ? { ...o, text } : o))
          }
          const newTextObj: TextObject = {
            id: editingTarget.id,
            type: 'text',
            x: editingTarget.x,
            y: editingTarget.y,
            text,
            color: activeColor,
            fontSize: 16,
          }
          return [...prev, newTextObj]
        })
        setSelectedObjectId(editingTarget.id)
      } else {
        setObjects((prev) => prev.filter((o) => o.id !== editingTarget.id))
        setSelectedObjectId(null)
      }
    }
    setEditingTarget(null)
    setTool('none') // After commit, switch back to regular selection mode automatically, so later move, resize or color switch is easy
  }

  // When a palette color or thickness is picked, apply it jointly to the currently selected object
  const handleColorChange = (c: string) => {
    setActiveColor(c)
    if (selectedObjectId) {
      setObjects((prev) =>
        prev.map((o) => (o.id === selectedObjectId && 'color' in o ? { ...o, color: c } : o)),
      )
    }
  }

  const handleStrokeWidthChange = (sw: number) => {
    setStrokeWidth(sw)
    if (selectedObjectId) {
      setObjects((prev) =>
        prev.map((o) => (o.id === selectedObjectId && 'strokeWidth' in o ? { ...o, strokeWidth: sw } : o)),
      )
    }
  }

  // Right-click quick exit or cancel selection
  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()

    // 1. If editing text, right-click cancels this text edit
    if (editingTarget) {
      setEditingTarget(null)
      return
    }

    // 2. If an object is selected, right-click deselects it
    if (selectedObjectId) {
      setSelectedObjectId(null)
      return
    }

    // 3. If a selection is established: right-click outside the selection exits the screenshot instantly; right-click inside cancels the selection
    if (selection) {
      const inside =
        e.clientX >= selection.x &&
        e.clientX <= selection.x + selection.width &&
        e.clientY >= selection.y &&
        e.clientY <= selection.y + selection.height
      if (!inside) {
        onClose()
        return
      }
      setSelection(null)
      setObjects([])
      setTool('none')
      return
    }

    // 4. No selection: right-click exits the screenshot instantly
    onClose()
  }

  return {
    // Tool bar and annotation state
    tool,
    setTool,
    activeColor,
    strokeWidth,
    handleColorChange,
    handleStrokeWidthChange,
    draftObject,
    // Text editing
    editingTarget,
    setEditingTarget,
    handleCommitEditing,
    textInputRef,
    // Cursor and canvas mouse events
    currentCursor,
    handleMouseMove,
    handleMouseDown,
    handleMouseUp,
    handleDoubleClick,
    handleContextMenu,
  }
}

/**
 * shotGeometry.ts — screenshot editor pure geometry / color pick / cursor / positioning helpers.
 * Responsibilities: color format conversion (HEX/RGB/HSL), resize-handle cursor styles,
 * selection and annotation object hit detection, dynamic cursor computation, toolbar and
 * magnifier positioning. All stateless pure functions; no React state held.
 * (Moved out of ScreenshotEditor.tsx as-is; the old component-closure reads became explicit params.)
 */
import type { AnnotationObject, ColorMode, Rect, ToolType } from './types'

// Color conversion
const rgbToHsl = (r: number, g: number, b: number): string => {
  const rNorm = r / 255
  const gNorm = g / 255
  const bNorm = b / 255
  const max = Math.max(rNorm, gNorm, bNorm)
  const min = Math.min(rNorm, gNorm, bNorm)
  let h = 0
  let s = 0
  const l = (max + min) / 2
  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    switch (max) {
      case rNorm: h = (gNorm - bNorm) / d + (gNorm < bNorm ? 6 : 0); break
      case gNorm: h = (bNorm - rNorm) / d + 2; break
      case bNorm: h = (rNorm - gNorm) / d + 4; break
    }
    h = Math.round(h * 60)
  }
  return `hsl(${h}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`
}

export const formatColor = (r: number, g: number, b: number, mode: ColorMode): string => {
  if (mode === 'HEX') {
    const toHex = (v: number) => v.toString(16).padStart(2, '0').toUpperCase()
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`
  }
  if (mode === 'RGB') return `rgb(${r}, ${g}, ${b})`
  return rgbToHsl(r, g, b)
}

// Helper: the mouse pointer style for the resize handle (tells the user the size can be adjusted)
export const getResizeCursor = (handle: string): string => {
  switch (handle) {
    case 'nw':
    case 'se':
      return 'nwse-resize'
    case 'ne':
    case 'sw':
      return 'nesw-resize'
    case 'n':
    case 's':
      return 'ns-resize'
    case 'e':
    case 'w':
      return 'ew-resize'
    default:
      return 'move'
  }
}

// Detect a hit on the four-border resize handles of the selection
export const getHitSelectionHandle = (cx: number, cy: number, sel: Rect): string | null => {
  const handleHitDist = 8
  const { x, y, width: w, height: h } = sel
  const points: Array<[string, number, number]> = [
    ['nw', x, y], ['n', x + w / 2, y], ['ne', x + w, y],
    ['e', x + w, y + h / 2], ['se', x + w, y + h],
    ['s', x + w / 2, y + h], ['sw', x, y + h], ['w', x, y + h / 2],
  ]
  for (const [id, px, py] of points) {
    if (Math.hypot(cx - px, cy - py) <= handleHitDist) return id
  }
  return null
}

// Point-to-segment distance helper
export function distToSegment(p: { x: number; y: number }, v: { x: number; y: number }, w: { x: number; y: number }) {
  const l2 = (v.x - w.x) ** 2 + (v.y - w.y) ** 2
  if (l2 === 0) return Math.hypot(p.x - v.x, p.y - v.y)
  let tVal = ((p.x - v.x) * (w.x - v.x) + (p.y - v.y) * (w.y - v.y)) / l2
  tVal = Math.max(0, Math.min(1, tVal))
  return Math.hypot(p.x - (v.x + tVal * (w.x - v.x)), p.y - (v.y + tVal * (w.y - v.y)))
}

// Snapshot at the start of object drag/resize interaction (original inline type from useState)
export interface ShotObjectDragStart {
  x: number
  y: number
  handle?: string
  origObj: AnnotationObject
}

// Object hit detection (rect, ellipse, arrow with text, mosaic, text)
export const hitTestObject = (
  objects: AnnotationObject[],
  selectedObjectId: string | null,
  clientX: number,
  clientY: number,
): { obj: AnnotationObject; handle?: string } | null => {
  // Check in reverse order, preferring the topmost object
  for (let i = objects.length - 1; i >= 0; i--) {
    const obj = objects[i]

    if (obj.type === 'rect' || obj.type === 'circle' || obj.type === 'mosaic') {
      const { x, y, width: w, height: h } = obj
      // Check the 8 resize handles around the border (size)
      const handles: Array<[string, number, number]> = [
        ['nw', x, y], ['n', x + w / 2, y], ['ne', x + w, y],
        ['e', x + w, y + h / 2], ['se', x + w, y + h],
        ['s', x + w / 2, y + h], ['sw', x, y + h], ['w', x, y + h / 2],
      ]
      if (selectedObjectId === obj.id) {
        for (const [hName, hx, hy] of handles) {
          if (Math.hypot(clientX - hx, clientY - hy) <= 8) {
            return { obj, handle: hName }
          }
        }
      }
      // Check inside or on the border of a rect/ellipse (drag to move)
      if (clientX >= x - 4 && clientX <= x + w + 4 && clientY >= y - 4 && clientY <= y + h + 4) {
        return { obj }
      }
    } else if (obj.type === 'arrow') {
      // Check the arrow start handle (non-arrow end) and end handle (arrow end)
      if (selectedObjectId === obj.id) {
        if (Math.hypot(clientX - obj.x1, clientY - obj.y1) <= 10) return { obj, handle: 'p1' }
        if (Math.hypot(clientX - obj.x2, clientY - obj.y2) <= 10) return { obj, handle: 'p2' }
      }
      // Check the connected text-box area at the non-arrow end (edit text)
      if (obj.text) {
        const textW = Math.max(60, obj.text.length * 14 + 16)
        const textH = 26
        const tx = obj.x1 - textW / 2
        const ty = obj.y1 - textH - 6
        if (clientX >= tx && clientX <= tx + textW && clientY >= ty && clientY <= ty + textH) {
          return { obj, handle: 'tailText' }
        }
      }
      // Check point-to-arrow-segment distance (drag to move)
      const dist = distToSegment({ x: clientX, y: clientY }, { x: obj.x1, y: obj.y1 }, { x: obj.x2, y: obj.y2 })
      if (dist <= 8) return { obj }
    } else if (obj.type === 'text') {
      const textW = Math.max(30, obj.text.length * (obj.fontSize * 0.75) + 16)
      const textH = Math.max(20, obj.fontSize * 1.25)

      // 1. The bottom-right resize handle when selected (size)
      if (selectedObjectId === obj.id) {
        const hx = obj.x + textW + 4
        const hy = obj.y + textH + 4
        if (Math.hypot(clientX - hx, clientY - hy) <= 9) {
          return { obj, handle: 'se' }
        }
      }

      // 2. Check the text's whole area (drag to move or double-click to edit)
      if (clientX >= obj.x - 6 && clientX <= obj.x + textW + 6 && clientY >= obj.y - 6 && clientY <= obj.y + textH + 6) {
        return { obj, handle: 'textBody' }
      }
    }
  }
  return null
}

// Dynamically compute the current cursor style, signaling the intended action (draggable, resizable, editable text, etc.)
export interface ShotCursorContext {
  clientX: number
  clientY: number
  /** Whether free selection dragging is in progress (originally isSelectingRef.current) */
  isSelecting: boolean
  isMovingSelection: boolean
  selectionResizeHandle: string | null
  isDraggingObject: boolean
  objectDragStart: ShotObjectDragStart | null
  selection: Rect | null
  tool: ToolType
  objects: AnnotationObject[]
  selectedObjectId: string | null
  hoveredWindowRect: Rect | null
}

export const computeCursor = (ctx: ShotCursorContext): string => {
  const {
    clientX,
    clientY,
    isSelecting,
    isMovingSelection,
    selectionResizeHandle,
    isDraggingObject,
    objectDragStart,
    selection,
    tool,
    objects,
    selectedObjectId,
    hoveredWindowRect,
  } = ctx
  // Selecting a box
  if (isSelecting) return 'crosshair'
  // Moving the selection as a whole
  if (isMovingSelection) return 'move'
  // Fine-tuning the selection border
  if (selectionResizeHandle) return getResizeCursor(selectionResizeHandle)
  // Dragging or resizing an annotation object
  if (isDraggingObject && objectDragStart) {
    if (objectDragStart.handle === 'tailText') return 'text'
    if (objectDragStart.handle === 'se') return 'nwse-resize'
    if (objectDragStart.handle === 'p1' || objectDragStart.handle === 'p2') return 'crosshair'
    if (objectDragStart.handle) return getResizeCursor(objectDragStart.handle)
    return 'move'
  }

  // When a selection is established
  if (selection) {
    // 1. Check whether over a selection resize handle (size)
    if (tool === 'none') {
      const selHandle = getHitSelectionHandle(clientX, clientY, selection)
      if (selHandle) return getResizeCursor(selHandle)
    }

    // 2. Check whether hovering an existing annotation object or its handles
    const hit = hitTestObject(objects, selectedObjectId, clientX, clientY)
    if (hit) {
      if (hit.handle === 'tailText') return 'text' // Arrow text: edit text
      if (hit.handle === 'se') return 'nwse-resize' // Text resize handle: size
      if (hit.handle === 'p1' || hit.handle === 'p2') return 'crosshair' // Arrow endpoint
      if (hit.handle && hit.handle !== 'textBody') return getResizeCursor(hit.handle) // Geometric object 8-way resize handle: size
      if (hit.obj.type === 'text') {
        return tool === 'text' ? 'text' : 'move' // Text object: text when the tool is text, move (draggable) in normal mode
      }
      if (tool === 'none') return 'move' // Geometric object/arrow: draggable to move
    }

    // 3. Inside the selection
    const inside =
      clientX >= selection.x &&
      clientX <= selection.x + selection.width &&
      clientY >= selection.y &&
      clientY <= selection.y + selection.height
    if (inside) {
      if (tool === 'none') return 'move' // Drag the whole selection box
      if (tool === 'text') return 'text' // Click to type text
      return 'crosshair' // Drawing-tool crosshair
    }

    return 'crosshair'
  }

  // Before a selection is drawn: if hovering a detected candidate window, hint that a click selects it
  if (hoveredWindowRect) return 'pointer'
  return 'crosshair'
}

// Dynamically position the toolbar
export const getToolbarStyle = (selection: Rect | null): React.CSSProperties => {
  if (!selection) return { display: 'none' }
  const toolbarWidth = 370
  const toolbarHeight = 44
  let left = selection.x + selection.width - toolbarWidth
  left = Math.max(10, Math.min(window.innerWidth - toolbarWidth - 10, left))
  let top = selection.y + selection.height + 10
  if (top + toolbarHeight > window.innerHeight - 10) {
    top = selection.y - toolbarHeight - 10
    if (top < 10) top = Math.max(10, selection.y + 10)
  }
  return { left: `${left}px`, top: `${top}px` }
}

// Dynamically position the magnifier
export const getLoupeStyle = (mousePos: { x: number; y: number }): React.CSSProperties => {
  const loupeWidth = 115
  const loupeHeight = 160
  let left = mousePos.x + 16
  let top = mousePos.y + 16
  if (left + loupeWidth > window.innerWidth - 10) left = mousePos.x - loupeWidth - 16
  if (top + loupeHeight > window.innerHeight - 10) top = mousePos.y - loupeHeight - 16
  return { left: `${left}px`, top: `${top}px` }
}

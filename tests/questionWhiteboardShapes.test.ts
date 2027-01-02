// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import {
  correctWhiteboardStroke,
  detectCircle,
  detectStraightLine,
} from '../src/components/learn/questionBank/whiteboardShapes'
import {
  buildBrushRibbon,
  circleFromStrokePoints,
  smoothBrushPoints,
} from '../src/components/learn/questionBank/whiteboardRenderer'
import {
  WHITEBOARD_PEN_WIDTH,
  type WhiteboardPoint,
  type WhiteboardStroke,
} from '../src/components/learn/questionBank/whiteboardModel'

function stroke(points: WhiteboardPoint[], overrides: Partial<WhiteboardStroke> = {}): WhiteboardStroke {
  return {
    id: 's1',
    tool: 'pen',
    color: 'ink',
    width: WHITEBOARD_PEN_WIDTH,
    points,
    ...overrides,
  }
}

function circlePoints(center: { x: number; y: number }, radius: number, count = 60, wobble = 0): WhiteboardPoint[] {
  const points: WhiteboardPoint[] = []
  for (let i = 0; i <= count; i += 1) {
    const angle = (Math.PI * 2 * i) / count
    const r = radius + Math.sin(i * 1.7) * wobble
    points.push({ x: center.x + Math.cos(angle) * r, y: center.y + Math.sin(angle) * r })
  }
  return points
}

describe('whiteboard shape assist', () => {
  it('snaps nearly straight pen strokes to a two-point line but rejects curves', () => {
    const line = detectStraightLine([
      { x: 10, y: 10 },
      { x: 60, y: 12 },
      { x: 110, y: 9 },
      { x: 160, y: 11 },
    ])
    expect(line).not.toBeNull()
    expect(line?.start).toMatchObject({ x: 10, y: 10 })
    expect(line?.end).toMatchObject({ x: 160, y: 11 })

    const curved: WhiteboardPoint[] = []
    for (let x = 0; x <= 160; x += 10) curved.push({ x, y: Math.sin(x / 40) * 30 })
    expect(detectStraightLine(curved)).toBeNull()

    const snapped = correctWhiteboardStroke(stroke([
      { x: 10, y: 10 },
      { x: 80, y: 12 },
      { x: 150, y: 9 },
    ]))
    expect(snapped.shape).toBe('line')
    expect(snapped.points).toEqual([{ x: 10, y: 10 }, { x: 150, y: 9 }])
  })

  it('snaps closed freehand loops to an exact circle and rejects arcs, tiny loops and squares', () => {
    const points = circlePoints({ x: 200, y: 150 }, 64, 70, 3)
    const fitted = detectCircle(points)
    expect(fitted).not.toBeNull()
    expect(fitted?.center.x).toBeCloseTo(200, 0)
    expect(fitted?.center.y).toBeCloseTo(150, 0)
    expect(fitted?.radius).toBeCloseTo(64, 0)

    const snapped = correctWhiteboardStroke(stroke(points))
    expect(snapped.shape).toBe('circle')
    const geometry = circleFromStrokePoints(snapped.points)
    expect(geometry?.center.x).toBeCloseTo(200, 0)
    expect(geometry?.center.y).toBeCloseTo(150, 0)
    expect(geometry?.radius).toBeCloseTo(64, 0)
    expect(snapped.points[0].x).toBeCloseTo(points[0].x, 1)

    // Half circle / open arc does not count as a circle.
    const arc = circlePoints({ x: 200, y: 150 }, 64, 30, 0).slice(0, 18)
    expect(detectCircle(arc)).toBeNull()

    // Tiny loops (like handwritten 'o') stay untouched.
    expect(detectCircle(circlePoints({ x: 20, y: 20 }, 8, 24, 0))).toBeNull()

    // A square is closed but its radial variance / isoperimetric ratio gives it away.
    const square: WhiteboardPoint[] = []
    const corners = [{ x: 100, y: 100 }, { x: 260, y: 100 }, { x: 260, y: 260 }, { x: 100, y: 260 }]
    for (let side = 0; side < 4; side += 1) {
      const a = corners[side]
      const b = corners[(side + 1) % 4]
      for (let step = 0; step < 12; step += 1) {
        const t = step / 12
        square.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
      }
    }
    square.push(square[0])
    expect(detectCircle(square)).toBeNull()
  })

  it('leaves highlighter strokes and already-corrected shapes untouched', () => {
    const points = circlePoints({ x: 0, y: 0 }, 50, 40, 0)
    const highlighterStroke = stroke(points, { tool: 'highlighter' })
    expect(correctWhiteboardStroke(highlighterStroke)).toBe(highlighterStroke)
    expect(highlighterStroke.shape).toBeUndefined()

    const line = stroke([{ x: 0, y: 0 }, { x: 100, y: 0 }], { shape: 'line' })
    expect(correctWhiteboardStroke(line)).toBe(line)
  })
})

describe('whiteboard brush rendering', () => {
  it('smooths pen input while preserving endpoints', () => {
    const raw: WhiteboardPoint[] = [
      { x: 0, y: 0 },
      { x: 20, y: 10 },
      { x: 40, y: 0 },
    ]
    const smoothed = smoothBrushPoints(raw, 2)
    expect(smoothed.length).toBeGreaterThan(raw.length)
    expect(smoothed[0]).toMatchObject({ x: 0, y: 0 })
    expect(smoothed[smoothed.length - 1]).toMatchObject({ x: 40, y: 0 })
  })

  it('builds a tapered variable-width ribbon so strokes get a brush tip', () => {
    const pen = stroke([
      { x: 0, y: 50, pressure: 0.9 },
      { x: 40, y: 50, pressure: 0.9 },
      { x: 80, y: 50, pressure: 0.9 },
      { x: 120, y: 50, pressure: 0.9 },
      { x: 160, y: 50, pressure: 0.9 },
    ])
    const ribbon = buildBrushRibbon(pen)!
    expect(ribbon.left.length).toBeGreaterThan(8)
    expect(ribbon.right.length).toBe(ribbon.left.length)
    const thicknessAt = (index: number) =>
      Math.hypot(ribbon.left[index].x - ribbon.right[index].x, ribbon.left[index].y - ribbon.right[index].y)
    const middle = Math.floor(ribbon.left.length / 2)
    expect(thicknessAt(middle)).toBeGreaterThan(thicknessAt(0) * 2)
    expect(thicknessAt(middle)).toBeGreaterThan(thicknessAt(ribbon.left.length - 1) * 2)
    expect(buildBrushRibbon(pen)).toBe(ribbon)
  })
})

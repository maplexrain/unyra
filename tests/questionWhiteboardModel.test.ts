// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import {
  WHITEBOARD_HIGHLIGHTER_WIDTH,
  WHITEBOARD_PEN_WIDTH,
  hitTestStroke,
  normalizeRect,
  sanitizeWhiteboardStrokes,
  scaleStrokesAroundAnchor,
  selectionHandleAt,
  selectionScaleFactor,
  selectionScaleGeometry,
  strokesIntersectingRect,
  translateStrokes,
  type WhiteboardStroke,
} from '../src/components/learn/questionBank/whiteboardModel'
import {
  loadWhiteboardStrokes,
  saveWhiteboardStrokes,
  whiteboardStorageKey,
} from '../src/components/learn/questionBank/whiteboardStorage'

afterEach(() => {
  window.localStorage.clear()
})

function stroke(overrides: Partial<WhiteboardStroke> = {}): WhiteboardStroke {
  return {
    id: 's1',
    tool: 'pen',
    color: 'ink',
    width: WHITEBOARD_PEN_WIDTH,
    points: [
      { x: 10, y: 10 },
      { x: 50, y: 10 },
    ],
    ...overrides,
  }
}

describe('question whiteboard model', () => {
  it('hit tests the topmost stroke and box-selects intersecting strokes', () => {
    const first = stroke({ id: 'first' })
    const second = stroke({ id: 'second', points: [{ x: 200, y: 200 }, { x: 260, y: 240 }] })
    expect(hitTestStroke([first, second], { x: 30, y: 12 })).toBe('first')
    expect(hitTestStroke([first, second], { x: 230, y: 220 })).toBe('second')
    expect(hitTestStroke([first, second], { x: 120, y: 120 })).toBeNull()

    const rect = normalizeRect({ x: 220, y: 180 }, { x: 150, y: 260 })
    expect(strokesIntersectingRect([first, second], rect)).toEqual(['second'])
  })

  it('finds corner handles and scales selected strokes uniformly around the opposite corner', () => {
    const bounds = { x: 0, y: 0, width: 100, height: 60 }
    expect(selectionHandleAt(bounds, { x: 3, y: 2 })).toBe('nw')
    expect(selectionHandleAt(bounds, { x: 100, y: 60 })).toBe('se')
    expect(selectionHandleAt(bounds, { x: 50, y: 30 })).toBeNull()
    expect(selectionScaleGeometry(bounds, 'se')).toEqual({
      anchor: { x: 0, y: 0 },
      corner: { x: 100, y: 60 },
    })
    expect(selectionScaleFactor({ x: 0, y: 0 }, { x: 100, y: 60 }, { x: 200, y: 120 })).toBe(2)
    expect(selectionScaleFactor({ x: 0, y: 0 }, { x: 100, y: 60 }, { x: -50, y: 0 })).toBeGreaterThan(0)

    const selected = stroke()
    const other = stroke({ id: 's2', points: [{ x: 300, y: 300 }] })
    const scaled = scaleStrokesAroundAnchor(
      [selected, other],
      new Set(['s1']),
      { x: 0, y: 0 },
      2,
    )
    expect(scaled[0].points).toEqual([
      { x: 20, y: 20 },
      { x: 100, y: 20 },
    ])
    expect(scaled[0].width).toBe(WHITEBOARD_PEN_WIDTH * 2)
    expect(scaled[1]).toBe(other)
  })

  it('translates only selected strokes', () => {
    const selected = stroke()
    const other = stroke({ id: 's2', points: [{ x: 300, y: 300 }] })
    const moved = translateStrokes([selected, other], new Set(['s1']), 15, -5)
    expect(moved[0].points).toEqual([
      { x: 25, y: 5 },
      { x: 65, y: 5 },
    ])
    expect(moved[1]).toBe(other)
  })

  it('sanitizes persisted payloads and round-trips per goal/question', () => {
    const clean = sanitizeWhiteboardStrokes([
      {
        id: 'ok',
        tool: 'highlighter',
        color: 'amber',
        width: 0,
        points: [{ x: 1, y: 2 }, { x: 'bad', y: 3 }, { x: 4, y: 5 }],
      },
      { tool: 'pen', color: 'neon', points: [{ x: 8, y: 9 }] },
      { tool: 'unknown', points: [{ x: 1, y: 1 }] },
      { tool: 'pen', points: [] },
      null,
    ])
    expect(clean).toHaveLength(2)
    expect(clean[0].id).toBe('ok')
    expect(clean[0].width).toBe(WHITEBOARD_HIGHLIGHTER_WIDTH)
    expect(clean[0].points).toEqual([{ x: 1, y: 2 }, { x: 4, y: 5 }])
    expect(clean[1].color).toBe('ink')
    expect(clean[1].width).toBe(WHITEBOARD_PEN_WIDTH)
    expect(clean[1].id).toBeTruthy()

    saveWhiteboardStrokes('goal-a', 'q1', clean)
    expect(loadWhiteboardStrokes('goal-a', 'q1')).toEqual(clean)
    expect(loadWhiteboardStrokes('goal-b', 'q1')).toEqual([])
    window.localStorage.setItem(whiteboardStorageKey('goal-a', 'q1'), '{broken')
    expect(loadWhiteboardStrokes('goal-a', 'q1')).toEqual([])
    saveWhiteboardStrokes('goal-a', 'q1', [])
    expect(window.localStorage.getItem(whiteboardStorageKey('goal-a', 'q1'))).toBeNull()
  })
})

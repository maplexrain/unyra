// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyLearnStore } from '../src/learn/store/empty'
import QuestionBankOverlay from '../src/components/learn/questionBank/QuestionBankOverlay'
import { loadWhiteboardStrokes } from '../src/components/learn/questionBank/whiteboardStorage'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function fakeContext(): CanvasRenderingContext2D {
  return {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    closePath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    setLineDash: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    globalAlpha: 1,
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
  } as unknown as CanvasRenderingContext2D
}

function pointer(type: string, x: number, y: number): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
    button: 0,
    buttons: type === 'pointerup' ? 0 : 1,
    clientX: x,
    clientY: y,
  })
}

const originalGetContext = HTMLCanvasElement.prototype.getContext

beforeEach(() => {
  window.localStorage.clear()
  HTMLCanvasElement.prototype.getContext = vi.fn(() => fakeContext()) as unknown as typeof HTMLCanvasElement.prototype.getContext
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 1000,
    bottom: 700,
    width: 1000,
    height: 700,
    toJSON: () => ({}),
  } as DOMRect)
})

afterEach(() => {
  HTMLCanvasElement.prototype.getContext = originalGetContext
  vi.restoreAllMocks()
  window.localStorage.clear()
})

function makeStore() {
  const store = emptyLearnStore()
  store.questionBank = {
    g1: [
      {
        id: 'q1',
        tags: ['algebra'],
        title: 'What is $1+1$?',
        type: 'single',
        options: ['1', '2'],
        answer: '2',
      },
    ],
  }
  return store
}

async function mountOverlay() {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(createElement(QuestionBankOverlay, { goalId: 'g1', store: makeStore(), onClose: vi.fn() }))
  })
  return { host, root }
}

async function openFirstQuestion(host: HTMLElement) {
  const card = host.querySelector<HTMLElement>('[data-question-bank-item="q1"]')!
  await act(async () => {
    card.click()
  })
}

describe('question whiteboard secondary page entry', () => {
  it('keeps the question bank on the list when a question card is clicked', async () => {
    const { host, root } = await mountOverlay()
    const card = host.querySelector<HTMLElement>('[data-question-bank-item="q1"]')!
    expect(card.getAttribute('role')).toBeNull()
    expect(card.getAttribute('tabindex')).toBeNull()

    await act(async () => {
      card.click()
    })

    const overlay = host.querySelector<HTMLElement>('[data-floating-window="question-bank"]')!
    expect(overlay.getAttribute('data-floating-window-expanded')).toBeNull()
    expect(overlay.querySelector<HTMLElement>('.topo-window')!.className).toContain('h-[85vh]')
    expect(host.querySelector('[data-question-bank-window]')).not.toBeNull()
    expect(host.querySelector('[data-question-whiteboard]')).toBeNull()

    await act(async () => root.unmount())
    host.remove()
  })
})

// The whiteboard implementation is kept for now; these integration tests stay parked
// until the secondary-page entry is re-enabled.
describe.skip('question whiteboard secondary page', () => {
  it('clicking a bank card expands the window to the full viewport whiteboard with the question pinned top-left and a bottom toolbar', async () => {
    const { host, root } = await mountOverlay()
    await openFirstQuestion(host)

    const overlay = host.querySelector<HTMLElement>('[data-floating-window="question-bank"]')!
    expect(overlay.getAttribute('data-floating-window-expanded')).toBe('true')
    const win = overlay.querySelector<HTMLElement>('.topo-window')!
    expect(win.className).toContain('h-screen')
    expect(win.className).toContain('w-screen')
    expect(win.className).toContain('qb-whiteboard-window')

    const board = host.querySelector<HTMLElement>('[data-question-whiteboard="q1"]')!
    expect(board).not.toBeNull()
    expect(board.getAttribute('data-whiteboard-tool')).toBe('pen')
    expect(host.querySelector('[data-question-bank-window]')).toBeNull()

    // Question content is pinned in the top-left panel with tags and highlighted options.
    const questionPanel = host.querySelector<HTMLElement>('[data-whiteboard-question]')!
    expect(questionPanel.textContent).toContain('1+1')
    expect(questionPanel.textContent).toContain('#algebra')
    expect(questionPanel.querySelector('[data-question-bank-option-correct="true"]')?.textContent).toContain('2')
    expect(host.querySelector('[data-whiteboard-back]')).not.toBeNull()

    // Bottom horizontal toolbar offers select, pen and highlighter plus colors / history actions.
    const toolbar = host.querySelector<HTMLElement>('[data-whiteboard-toolbar]')!
    expect(toolbar.getAttribute('role')).toBe('toolbar')
    expect(toolbar.querySelector('[data-whiteboard-tool="select"]')).not.toBeNull()
    expect(toolbar.querySelector('[data-whiteboard-tool="pen"]')).not.toBeNull()
    expect(toolbar.querySelector('[data-whiteboard-tool="highlighter"]')).not.toBeNull()
    expect(toolbar.querySelectorAll('[data-whiteboard-color]')).toHaveLength(5)
    expect(toolbar.querySelector('[data-whiteboard-action="undo"]')).not.toBeNull()

    const highlighter = toolbar.querySelector<HTMLElement>('[data-whiteboard-tool="highlighter"]')!
    await act(async () => {
      highlighter.click()
    })
    expect(board.getAttribute('data-whiteboard-tool')).toBe('highlighter')
    expect(highlighter.getAttribute('data-active')).toBe('true')

    await act(async () => root.unmount())
    host.remove()
  })

  it('draws strokes with pen / highlighter, supports undo / redo / clear, and persists per question', async () => {
    const { host, root } = await mountOverlay()
    await openFirstQuestion(host)
    const board = host.querySelector<HTMLElement>('[data-question-whiteboard="q1"]')!
    const canvas = host.querySelector<HTMLCanvasElement>('[data-whiteboard-canvas]')!

    await act(async () => {
      canvas.dispatchEvent(pointer('pointerdown', 100, 100))
      canvas.dispatchEvent(pointer('pointermove', 130, 120))
      canvas.dispatchEvent(pointer('pointermove', 160, 100))
      canvas.dispatchEvent(pointer('pointerup', 160, 100))
    })
    expect(board.getAttribute('data-whiteboard-strokes')).toBe('1')
    const saved = loadWhiteboardStrokes('g1', 'q1')
    expect(saved).toHaveLength(1)
    expect(saved[0].tool).toBe('pen')
    expect(saved[0].color).toBe('ink')
    expect(saved[0].points.length).toBeGreaterThanOrEqual(2)

    // Highlighter uses the broad translucent stroke width and the active color token.
    await act(async () => {
      host.querySelector<HTMLElement>('[data-whiteboard-tool="highlighter"]')!.click()
    })
    await act(async () => {
      canvas.dispatchEvent(pointer('pointerdown', 200, 200))
      canvas.dispatchEvent(pointer('pointermove', 260, 220))
      canvas.dispatchEvent(pointer('pointerup', 260, 220))
    })
    expect(board.getAttribute('data-whiteboard-strokes')).toBe('2')
    expect(loadWhiteboardStrokes('g1', 'q1')[1].tool).toBe('highlighter')
    expect(loadWhiteboardStrokes('g1', 'q1')[1].width).toBeGreaterThan(10)

    await act(async () => {
      host.querySelector<HTMLElement>('[data-whiteboard-action="undo"]')!.click()
    })
    expect(board.getAttribute('data-whiteboard-strokes')).toBe('1')
    await act(async () => {
      host.querySelector<HTMLElement>('[data-whiteboard-action="redo"]')!.click()
    })
    expect(board.getAttribute('data-whiteboard-strokes')).toBe('2')
    await act(async () => {
      host.querySelector<HTMLElement>('[data-whiteboard-action="clear"]')!.click()
    })
    expect(board.getAttribute('data-whiteboard-strokes')).toBe('0')
    expect(loadWhiteboardStrokes('g1', 'q1')).toEqual([])

    await act(async () => root.unmount())
    host.remove()
  })

  it('select tool box-selects, drags selected strokes, and back / Esc return to the question list', async () => {
    const { host, root } = await mountOverlay()
    await openFirstQuestion(host)
    const board = host.querySelector<HTMLElement>('[data-question-whiteboard="q1"]')!
    const canvas = host.querySelector<HTMLCanvasElement>('[data-whiteboard-canvas]')!

    await act(async () => {
      canvas.dispatchEvent(pointer('pointerdown', 100, 100))
      canvas.dispatchEvent(pointer('pointermove', 140, 100))
      canvas.dispatchEvent(pointer('pointerup', 140, 100))
    })
    expect(board.getAttribute('data-whiteboard-strokes')).toBe('1')

    await act(async () => {
      host.querySelector<HTMLElement>('[data-whiteboard-tool="select"]')!.click()
    })
    // Drag the selected stroke to the right/down.
    await act(async () => {
      canvas.dispatchEvent(pointer('pointerdown', 120, 100))
      canvas.dispatchEvent(pointer('pointermove', 150, 130))
      canvas.dispatchEvent(pointer('pointerup', 150, 130))
    })
    expect(board.getAttribute('data-whiteboard-selected')).toBe('1')
    const moved = loadWhiteboardStrokes('g1', 'q1')[0]
    expect(moved.points[0]).toMatchObject({ x: 130, y: 130 })
    expect(moved.points[moved.points.length - 1]).toMatchObject({ x: 170, y: 130 })

    // Back returns to the 90vw × 85vh question list.
    await act(async () => {
      host.querySelector<HTMLElement>('[data-whiteboard-back]')!.click()
    })
    const overlay = host.querySelector<HTMLElement>('[data-floating-window="question-bank"]')!
    expect(overlay.getAttribute('data-floating-window-expanded')).toBeNull()
    expect(overlay.querySelector<HTMLElement>('.topo-window')!.className).toContain('h-[85vh]')
    expect(host.querySelector('[data-question-bank-item="q1"]')).not.toBeNull()

    // Esc on the whiteboard page goes back to the list instead of closing the overlay.
    await openFirstQuestion(host)
    expect(overlay.getAttribute('data-floating-window-expanded')).toBe('true')
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(overlay.getAttribute('data-floating-window-expanded')).toBeNull()
    expect(host.querySelector('[data-question-bank-item="q1"]')).not.toBeNull()

    await act(async () => root.unmount())
    host.remove()
  })

  it('auto-corrects pen strokes into clean lines and circles, and the toolbar toggle disables it', async () => {
    const { host, root } = await mountOverlay()
    await openFirstQuestion(host)
    const board = host.querySelector<HTMLElement>('[data-question-whiteboard="q1"]')!
    const canvas = host.querySelector<HTMLCanvasElement>('[data-whiteboard-canvas]')!
    const assist = host.querySelector<HTMLElement>('[data-whiteboard-shape-assist]')!
    expect(assist.getAttribute('data-active')).toBe('true')
    expect(assist.getAttribute('aria-pressed')).toBe('true')

    // Slightly wobbly horizontal stroke snaps to a two-point line.
    await act(async () => {
      canvas.dispatchEvent(pointer('pointerdown', 100, 100))
      canvas.dispatchEvent(pointer('pointermove', 130, 102))
      canvas.dispatchEvent(pointer('pointermove', 170, 99))
      canvas.dispatchEvent(pointer('pointerup', 220, 101))
    })
    let saved = loadWhiteboardStrokes('g1', 'q1')
    expect(saved).toHaveLength(1)
    expect(saved[0].shape).toBe('line')
    expect(saved[0].points).toHaveLength(2)
    expect(saved[0].points[0].x).toBeCloseTo(100)
    expect(saved[0].points[1].x).toBeCloseTo(220)

    // Turning shape assist off leaves freehand strokes raw.
    await act(async () => {
      assist.click()
    })
    expect(assist.getAttribute('aria-pressed')).toBe('false')
    await act(async () => {
      canvas.dispatchEvent(pointer('pointerdown', 100, 200))
      canvas.dispatchEvent(pointer('pointermove', 160, 202))
      canvas.dispatchEvent(pointer('pointerup', 220, 200))
    })
    saved = loadWhiteboardStrokes('g1', 'q1')
    expect(saved).toHaveLength(2)
    expect(saved[1].shape).toBeUndefined()

    // With assist back on, a closed freehand loop snaps to an exact circle.
    await act(async () => {
      assist.click()
    })
    const center = { x: 420, y: 360 }
    const radius = 70
    const angleAt = (i: number) => (Math.PI * 2 * i) / 28
    const at = (i: number) => ({
      x: center.x + Math.cos(angleAt(i)) * radius,
      y: center.y + Math.sin(angleAt(i)) * radius,
    })
    await act(async () => {
      const first = at(0)
      canvas.dispatchEvent(pointer('pointerdown', first.x, first.y))
      for (let i = 1; i < 28; i += 1) {
        const p = at(i)
        canvas.dispatchEvent(pointer('pointermove', p.x, p.y))
      }
      const last = at(28)
      canvas.dispatchEvent(pointer('pointerup', last.x, last.y))
    })
    saved = loadWhiteboardStrokes('g1', 'q1')
    expect(saved).toHaveLength(3)
    expect(saved[2].shape).toBe('circle')
    expect(saved[2].points.length).toBeGreaterThan(20)
    expect(saved[2].points[0].x).toBeCloseTo(center.x + radius, 1)
    expect(board.getAttribute('data-whiteboard-strokes')).toBe('3')

    await act(async () => root.unmount())
    host.remove()
  })
})

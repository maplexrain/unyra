// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import {
  FLAG_CANVAS_H,
  FLAG_CANVAS_W,
  FLAG_CLOTH,
  FLAG_POLE_TOP_Y,
  NodeClaimFlag,
} from '../src/components/learn/structure/NodeClaimFlag'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('NodeClaimFlag 比例与飘动', () => {
  let rafQueue: FrameRequestCallback[]
  let ctxDrawCounts: Array<{ count: number }>
  let origGetContext: typeof HTMLCanvasElement.prototype.getContext

  beforeEach(() => {
    rafQueue = []
    ctxDrawCounts = []
    origGetContext = HTMLCanvasElement.prototype.getContext
    // WebGL unavailable -> exercise 2D fallback path with a recording 2D stub
    HTMLCanvasElement.prototype.getContext = ((kind: string) => {
      if (kind !== '2d') return null
      const counter = { count: 0 }
      ctxDrawCounts.push(counter)
      const ctx = {
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: vi.fn(),
        closePath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        arc: vi.fn(),
        ellipse: vi.fn(),
        roundRect: vi.fn(),
        clip: vi.fn(),
        fill: vi.fn(),
        stroke: vi.fn(),
        fillRect: vi.fn(),
        strokeRect: vi.fn(),
        fillText: vi.fn(),
        clearRect: vi.fn(),
        setTransform: vi.fn(),
        transform: vi.fn(),
        drawImage: vi.fn(() => {
          counter.count += 1
        }),
        fillStyle: '',
        strokeStyle: '',
        globalAlpha: 1,
        lineWidth: 1,
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
        font: '',
        textAlign: 'left',
        textBaseline: 'alphabetic',
      }
      return ctx as unknown as CanvasRenderingContext2D
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb)
      return rafQueue.length
    })
    vi.stubGlobal('cancelAnimationFrame', () => {})
  })

  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = origGetContext
    vi.unstubAllGlobals()
  })

  it('旗面接近 4:3 比例、旗杆不高、旗面下沿贴近卡片上沿', () => {
    const ratio = FLAG_CLOTH.width / FLAG_CLOTH.height
    expect(ratio).toBeGreaterThan(1.25)
    expect(ratio).toBeLessThan(1.5)
    // 整个旗盒在卡片上方（bottom: 100%），卡片上边框对应 canvas y = FLAG_CANVAS_H
    const cardTopY = FLAG_CANVAS_H
    const poleRise = cardTopY - FLAG_POLE_TOP_Y
    expect(poleRise).toBeLessThanOrEqual(55)
    // 旗面底部（静止时）离卡片上边框 8~14px，贴近但不压标题
    const restBottomGap = cardTopY - (FLAG_CLOTH.topY + FLAG_CLOTH.height)
    expect(restBottomGap).toBeGreaterThanOrEqual(8)
    expect(restBottomGap).toBeLessThanOrEqual(14)
    // 旗布左端收在旗杆后方，不留白缝
    expect(FLAG_CLOTH.hoistX).toBeLessThanOrEqual(FLAG_POLE_TOP_Y + 4)
  })

  it('主 canvas 按实际显示倍率分配像素缓冲，放大拓扑时保持清晰', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const origRect = Element.prototype.getBoundingClientRect
    Element.prototype.getBoundingClientRect = function () {
      return { width: FLAG_CANVAS_W * 2, height: FLAG_CANVAS_H * 2 } as DOMRect
    }

    const root = createRoot(host)
    act(() => {
      root.render(<NodeClaimFlag agentId="tutor" agentName="导师" avatarId="bot" />)
    })
    const canvas = host.querySelector('canvas') as HTMLCanvasElement
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5)
    expect(canvas.width).toBe(Math.round(FLAG_CANVAS_W * dpr * 2))
    expect(canvas.height).toBe(Math.round(FLAG_CANVAS_H * dpr * 2))

    // 旗杆是独立金属质感 SVG（圆柱渐变 + 金属球），且不伸进卡片内部
    const poleSvg = host.querySelector('svg.topo-claim-flag-pole')
    expect(poleSvg?.querySelector('linearGradient')).toBeTruthy()
    expect(poleSvg?.querySelector('radialGradient')).toBeTruthy()
    const shaft = poleSvg?.querySelector('rect')
    expect(shaft?.getAttribute('fill')).toMatch(/^url\(#/)
    const shaftBottom = Number(shaft?.getAttribute('y')) + Number(shaft?.getAttribute('height'))
    expect(shaftBottom).toBeLessThanOrEqual(FLAG_CANVAS_H)

    // 2D 回退路径下也在持续飘动（细分为 140 条布带）
    const mainCounter = ctxDrawCounts[0]
    const before = mainCounter.count
    expect(before).toBeGreaterThanOrEqual(140)
    const cb = rafQueue.shift()
    expect(cb).toBeTruthy()
    act(() => {
      cb?.(performance.now() + 300)
    })
    expect(mainCounter.count - before).toBeGreaterThanOrEqual(140)

    act(() => root.unmount())
    Element.prototype.getBoundingClientRect = origRect
    host.remove()
  })
})

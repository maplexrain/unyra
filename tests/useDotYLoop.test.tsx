// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import React, { useRef, useState, act } from 'react'
import { createRoot } from 'react-dom/client'
import { useDotYMeasurement } from '../src/components/learn/structure/useDotYMeasurement'
import type { CardView } from '../src/components/learn/structure/structureView'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

function rect(top: number, height: number, width: number): DOMRect {
  return {
    top,
    height,
    width,
    left: 0,
    right: width,
    bottom: top + height,
    x: 0,
    y: top,
    toJSON: () => ({}),
  } as DOMRect
}

function Harness(): React.ReactElement {
  const planeRef = useRef<HTMLDivElement>(null)
  const cameraRef = useRef({ zoom: 1 })
  const [dotY, setDotY] = useState<Record<string, number>>({})
  // Deliberately create a fresh array on every render to simulate an unstable displayCards reference
  const displayCards = [{ uuid: 'o1', kind: 'group' }] as unknown as CardView[]
  useDotYMeasurement({
    planeRef,
    displayCards,
    cameraRef,
    setDotY,
    revision: 'stable',
  })
  return (
    <div ref={planeRef}>
      <div data-node-id="o1">
        <span data-group-member-dot="a" data-group-member-dot-parent="o1" />
      </div>
      <span data-dot-y>{JSON.stringify(dotY)}</span>
    </div>
  )
}

describe('useDotYMeasurement loop guard', () => {
  it('displayCards 引用每次变化也不会无限 setState', () => {
    let tick = 0
    const original = HTMLElement.prototype.getBoundingClientRect
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.dataset?.nodeId) return rect(0, 300, 268)
      if (this.dataset?.groupMemberDot) {
        // Simulate layout jitter: the measured dot position differs by 2px each time
        tick += 1
        return rect(50 + (tick % 2) * 2, 10, 10)
      }
      return rect(0, 800, 800)
    }
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      act(() => {
        root.render(
          <React.StrictMode>
            <Harness />
          </React.StrictMode>,
        )
      })
      const text = container.querySelector('[data-dot-y]')?.textContent ?? ''
      expect(text).toMatch(/"o1\|a":\d+/)
      expect(text).not.toContain('o1|a":0')
    } finally {
      act(() => root.unmount())
      container.remove()
      HTMLElement.prototype.getBoundingClientRect = original
    }
  })
})

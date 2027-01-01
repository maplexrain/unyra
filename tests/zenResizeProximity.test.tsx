// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import ZenResizeHandles from '../src/components/learn/workspace/ZenResizeHandles'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const roots: Array<ReturnType<typeof createRoot>> = []
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
  document.body.innerHTML = ''
  localStorage.clear()
})

function pointerMove(clientX: number, clientY: number) {
  act(() => {
    window.dispatchEvent(new MouseEvent('pointermove', { clientX, clientY }))
  })
}

describe('教学文档阅读宽度拖拽线', () => {
  it('常态隐藏，鼠标进入任一拖拽线 100px 半径内才显示对应那条线', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push(root)
    act(() => {
      root.render(
        createElement(
          'div',
          {
            className: 'doc-measure doc-reader',
            ref: (el: HTMLDivElement | null) => {
              if (!el) return
              el.getBoundingClientRect = () =>
                ({ left: 200, right: 1000, top: 100, bottom: 900, width: 800, height: 800, x: 200, y: 100, toJSON() {} }) as DOMRect
            },
          },
          createElement(ZenResizeHandles),
        ),
      )
    })
    const left = host.querySelector<HTMLElement>('[data-zen-resize-handle="left"]')!
    const right = host.querySelector<HTMLElement>('[data-zen-resize-handle="right"]')!
    expect(left.className).toContain('opacity-0')
    expect(right.className).toContain('opacity-0')

    // 60px to the left of the left line → within 100px
    pointerMove(260, 400)
    expect(left.className).toContain('opacity-100')
    expect(right.className).toContain('opacity-0')

    // Middle of the reading column: >100px from both lines
    pointerMove(600, 400)
    expect(left.className).toContain('opacity-0')
    expect(right.className).toContain('opacity-0')

    // 50px to the right of the right line → within 100px
    pointerMove(950, 400)
    expect(right.className).toContain('opacity-100')
    expect(left.className).toContain('opacity-0')

    // Above the line segment by 200px: radial distance exceeds 100px even though horizontally aligned
    pointerMove(200, -100)
    expect(left.className).toContain('opacity-0')
    expect(right.className).toContain('opacity-0')

    act(() => {
      document.documentElement.dispatchEvent(new Event('pointerleave'))
    })
    expect(left.className).toContain('opacity-0')
  })
})

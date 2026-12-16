// @vitest-environment happy-dom
/**
 * Topology node focus: single click records the pre-entry camera, exiting focus restores it;
 * double-click focus does not write this snapshot.
 */
import { afterEach, describe, it, expect, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { StructureCanvas } from '../src/components/learn/structure/StructureCanvas'
import { emptyLearnStore } from '../src/learn/store/empty'
import type { LearnStore } from '../src/learn/types'
import { docNode } from './v4/storeFixture'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

afterEach(() => {
  vi.restoreAllMocks()
})

function createTestStore(): LearnStore {
  return {
    ...emptyLearnStore(),
    goals: [{ id: 'g1', title: '高数', rootNodeId: 'node-root', question: '高数', createdAt: 1, updatedAt: 1 }],
    nodes: {
      'node-root': docNode('node-root', '根文档', 'g1', '# 正文'),
      'child-node': docNode('child-node', '子文档', 'g1', '# 子文档正文'),
    },
    edges: [{ from: 'node-root', to: 'child-node', createdAt: 1 }],
  }
}

async function mountCanvas() {
  const container = document.createElement('div')
  document.body.appendChild(container)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, left: 0, top: 0, right: 900, bottom: 640, width: 900, height: 640,
    toJSON: () => ({}),
  } as DOMRect)
  const root = createRoot(container)
  act(() => {
    root.render(
      React.createElement(StructureCanvas, {
        store: createTestStore(),
        goalId: 'g1',
        onChange: vi.fn(),
        docs: {} as any,
        exams: {} as any,
      }),
    )
  })
  // Take the baseline only after ResizeObserver / first fit / camera transition have all settled
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400))
  })
  const plane = container.querySelector('.origin-top-left') as HTMLDivElement | null
  return { container, root, plane: plane! }
}

function clickNode(container: HTMLElement, id: string) {
  const card = container.querySelector(`[data-node-id="${id}"]`) as HTMLElement | null
  expect(card).toBeTruthy()
  const pointer = (type: string) =>
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
      button: 0,
      buttons: 1,
      clientX: 100,
      clientY: 100,
    })
  act(() => {
    card!.dispatchEvent(pointer('pointerdown'))
    card!.dispatchEvent(pointer('pointerup'))
  })
}

describe('拓扑节点单击 / 双击聚焦', () => {
  it('文件组默认展开，单击「文件」一级项可收起再展开', async () => {
    const { container, root } = await mountCanvas()
    const row = container.querySelector('[data-palette-top="file"]') as HTMLElement
    const canvas = container.querySelector('.topo-canvas') as HTMLElement
    const pointer = (type: string, x: number) =>
      new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true,
        button: 0, buttons: 1, clientX: x, clientY: 100,
      })

    expect(container.querySelector('[data-palette-sub="file"]')).toBeTruthy()
    act(() => {
      row.dispatchEvent(pointer('pointerdown', 100))
      canvas.dispatchEvent(pointer('pointerup', 100))
    })
    expect(container.querySelector('[data-palette-sub="file"]')).toBeNull()

    act(() => {
      row.dispatchEvent(pointer('pointerdown', 100))
      canvas.dispatchEvent(pointer('pointerup', 100))
    })
    expect(container.querySelector('[data-palette-sub="file"]')).toBeTruthy()

    act(() => root.unmount())
    container.remove()
  })

  it('单击聚焦后点空白退出，镜头和缩放恢复到进入前', async () => {
    const { container, root, plane } = await mountCanvas()
    const before = plane.style.transform
    expect(before).toContain('scale')

    clickNode(container, 'node-root')
    expect(container.querySelector('[data-node-focus="true"]')).toBeTruthy()
    const focused = plane.style.transform
    expect(focused).not.toBe(before)

    act(() => {
      const canvas = container.querySelector('.topo-canvas') as HTMLElement
      canvas.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1,
          clientX: 10, clientY: 10,
        }),
      )
    })
    expect(container.querySelector('[data-node-focus="true"]')).toBeNull()
    expect(plane.style.transform).toBe(before)

    act(() => root.unmount())
    container.remove()
  })

  it('双击聚焦不记录镜头，之后退出不会把镜头拉回进入前', async () => {
    const { container, root, plane } = await mountCanvas()
    const before = plane.style.transform

    // The first single click leaves a snapshot; double click should clear it immediately
    clickNode(container, 'node-root')
    act(() => {
      const canvas = container.querySelector('.topo-canvas') as HTMLElement
      canvas.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }))
    })
    const doubleClicked = plane.style.transform
    expect(doubleClicked).not.toBe(before)

    act(() => {
      const canvas = container.querySelector('.topo-canvas') as HTMLElement
      canvas.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1,
          clientX: 10, clientY: 10,
        }),
      )
    })
    expect(container.querySelector('[data-node-focus="true"]')).toBeNull()
    expect(plane.style.transform).toBe(doubleClicked)

    act(() => root.unmount())
    container.remove()
  })
})

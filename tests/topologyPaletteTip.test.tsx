// @vitest-environment happy-dom
/**
 * 拓扑图顶部节点菜单：每一项都带一个类型 tip，鼠标经过时由 CSS 显示。
 * 这里只验「tip 在 DOM 里且文案等于节点类型」；显隐规则在 topology-chrome.css。
 */
import { act, createElement, createRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { CanvasPalette } from '../src/components/learn/structure/CanvasChrome'
import { PALETTE } from '../src/components/learn/structure/canvasTypes'
import { kindLabel } from '../src/learn/v4/registry'

let root: Root | null = null
let host: HTMLDivElement | null = null

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

describe('拓扑图顶部节点菜单的类型 tip', () => {
  it('每个节点项都显示自己的类型', () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() => root!.render(createElement(CanvasPalette, { paletteRef: createRef<HTMLDivElement>() })))

    for (const kind of PALETTE) {
      const item = host.querySelector(`[data-palette-kind="${kind}"]`)
      expect(item, kind).toBeTruthy()
      const tip = item!.querySelector('.topo-tip')
      expect(tip, kind).toBeTruthy()
      expect(tip!.textContent).toBe(kindLabel(kind))
    }
  })
})

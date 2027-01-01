// @vitest-environment happy-dom
/**
 * Opening a preview used to jump while it was still growing; the contract now is: the reveal
 * finishes first, then the whole message bubble is framed once. These tests pin the geometry and
 * the "hidden panel drops its preview" behavior.
 */
import { act, createElement, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import {
  alignPreviewTopInList,
  centerPreviewInList,
  useDeliveryPreviewViewport,
} from '../src/components/agent/panel/useDeliveryPreviewViewport'
import {
  DeliveryPreviewScopeProvider,
  useDeliveryPreviewScope,
} from '../src/components/agent/panel/deliveryPreviewScope'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function rect(top: number, height: number, width = 480): DOMRect {
  return {
    top,
    bottom: top + height,
    height,
    width,
    left: 0,
    right: width,
    x: 0,
    y: top,
    toJSON: () => ({}),
  } as DOMRect
}

function setup(boxTop: number, boxHeight: number, viewHeight = 800, scrollTop = 200) {
  const scroll = document.createElement('div')
  scroll.setAttribute('data-message-scroll', '')
  const bubble = document.createElement('div')
  bubble.setAttribute('data-role-bubble', '')
  const block = document.createElement('div')
  bubble.appendChild(block)
  scroll.appendChild(bubble)
  document.body.appendChild(scroll)

  scroll.getBoundingClientRect = () => rect(0, viewHeight)
  block.getBoundingClientRect = () => rect(boxTop, boxHeight)
  const scrollTo = vi.fn()
  scroll.scrollTo = scrollTo
  Object.defineProperty(scroll, 'scrollTop', { value: scrollTop, writable: true })
  return { scroll, bubble, block, scrollTo }
}

describe('消息内预览展开后的扶正', () => {
  it('预览顶边贴紧列表顶部：短预览也一样', () => {
    const { block, scrollTo } = setup(500, 100)
    alignPreviewTopInList(block)
    expect(scrollTo).toHaveBeenCalledWith({ top: 700, behavior: 'smooth' })
  })

  it('高于视口的预览同样贴紧列表顶部', () => {
    const { block, scrollTo } = setup(500, 900)
    alignPreviewTopInList(block)
    expect(scrollTo).toHaveBeenCalledWith({ top: 700, behavior: 'smooth' })
  })

  it('高于列表的预览顶对齐，不再留出 12px 顶部空隙', () => {
    const { block, scrollTo } = setup(500, 900)
    centerPreviewInList(block)
    expect(scrollTo).toHaveBeenCalledWith({ top: 700, behavior: 'smooth' })
  })

  it('与列表可视区同高的预览，点标题栏扶正后上下边严丝合缝', () => {
    const { block, scrollTo } = setup(500, 1000, 1000)
    centerPreviewInList(block)
    expect(scrollTo).toHaveBeenCalledWith({ top: 700, behavior: 'smooth' })
  })
})

describe('消息内预览窗口高度跟随消息列表可视区', () => {
  it('打开期间把消息列表可视区高度写入 CSS 变量，供预览卡片撑满', async () => {
    const scroll = document.createElement('div')
    scroll.setAttribute('data-message-scroll', '')
    scroll.getBoundingClientRect = () => rect(0, 923)
    document.body.appendChild(scroll)

    function Probe() {
      const rootRef = useRef<HTMLDivElement | null>(null)
      useDeliveryPreviewViewport(true, 'preview-key', rootRef, () => {})
      return createElement('div', { ref: rootRef })
    }

    const host = document.createElement('div')
    scroll.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(createElement(Probe))
    })
    expect(scroll.style.getPropertyValue('--delivery-preview-viewport-h')).toBe('923px')
    act(() => root.unmount())
  })
})

describe('离开智能体页面时收起消息内预览', () => {
  it('面板 active=false 时清空 scope', async () => {
    let scope = null as ReturnType<typeof useDeliveryPreviewScope> | null
    function Probe() {
      scope = useDeliveryPreviewScope()
      return null
    }
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    await act(async () => {
      root.render(
        createElement(
          DeliveryPreviewScopeProvider,
          { active: true, children: createElement(Probe) },
        ),
      )
    })
    act(() => scope?.set('msg-1'))
    expect(scope?.get()).toBe('msg-1')

    await act(async () => {
      root.render(
        createElement(
          DeliveryPreviewScopeProvider,
          { active: false, children: createElement(Probe) },
        ),
      )
    })
    expect(scope?.get()).toBeNull()
  })
})
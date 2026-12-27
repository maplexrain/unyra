// @vitest-environment happy-dom
/**
 * Opening a preview used to jump while it was still growing; the contract now is: the reveal
 * finishes first, then the whole message bubble is framed once. These tests pin the geometry and
 * the "hidden panel drops its preview" behavior.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import {
  alignPreviewTopInList,
  centerPreviewInList,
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

  it('预览自身保持旧规则：高于列表时顶对齐', () => {
    const { block, scrollTo } = setup(500, 900)
    centerPreviewInList(block)
    expect(scrollTo).toHaveBeenCalledWith({ top: 688, behavior: 'smooth' })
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
// @vitest-environment happy-dom
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CanvasFlagButton, CanvasFlagMarker } from '../src/components/learn/structure/CanvasFlag'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let host: HTMLDivElement | null = null

function mount(ui: ReactElement): HTMLDivElement {
  host = document.createElement('div')
  host.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(ui))
  return host
}

function pointer(type: string, x: number, y: number): MouseEvent {
  return new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y })
}

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

describe('拓扑 Flag 按钮', () => {
  it('没有旗时显示可拖放的红旗，且没有召回按钮', () => {
    const el = mount(
      <CanvasFlagButton
        flag={null}
        containerRef={{ current: host }}
        toWorld={(x, y) => ({ x, y })}
        onPlace={() => {}}
        onJump={() => {}}
        onClear={() => {}}
      />,
    )
    const button = el.querySelector('[data-canvas-flag-button]')
    expect(button?.getAttribute('data-has-flag')).toBe('false')
    expect(el.querySelector('[data-canvas-flag-recall]')).toBeNull()
    expect(button?.querySelector('.topo-flag-art')).not.toBeNull()
    expect(button?.textContent).not.toContain('FLAG')
  })

  it('从圆钮里拖进画布，松手处换算成世界坐标并交给画布', () => {
    const onPlace = vi.fn()
    const container = { current: null as HTMLDivElement | null }
    const el = mount(
      <CanvasFlagButton
        flag={null}
        containerRef={container}
        toWorld={(x, y) => ({ x: x - 10, y: y - 10 })}
        onPlace={onPlace}
        onJump={() => {}}
        onClear={() => {}}
      />,
    )
    container.current = el
    const button = el.querySelector<HTMLButtonElement>('[data-canvas-flag-button]')!
    act(() => {
      button.dispatchEvent(pointer('pointerdown', 50, 50))
      button.dispatchEvent(pointer('pointermove', 150, 120))
      button.dispatchEvent(pointer('pointerup', 150, 120))
    })
    expect(onPlace).toHaveBeenCalledWith({ x: 140, y: 110 })
  })

  it('已有旗时圆钮变灰：点击跳转，下方召回会清掉旗', () => {
    const onJump = vi.fn()
    const onClear = vi.fn()
    const el = mount(
      <CanvasFlagButton
        flag={{ x: 30, y: 40 }}
        containerRef={{ current: host }}
        toWorld={(x, y) => ({ x, y })}
        onPlace={() => {}}
        onJump={onJump}
        onClear={onClear}
      />,
    )
    const button = el.querySelector<HTMLButtonElement>('[data-canvas-flag-button]')!
    expect(button.getAttribute('data-has-flag')).toBe('true')
    act(() => button.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(onJump).toHaveBeenCalledTimes(1)

    const recall = el.querySelector<HTMLButtonElement>('[data-canvas-flag-recall]')!
    act(() => recall.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(onClear).toHaveBeenCalledTimes(1)
  })
})

describe('画布里的红旗', () => {
  it('拖拽后按世界坐标写回新位置', () => {
    const onChange = vi.fn()
    const el = mount(
      <CanvasFlagMarker
        flag={{ x: 20, y: 30 }}
        toWorld={(x, y) => ({ x: x + 1, y: y + 1 })}
        onChange={onChange}
      />,
    )
    const marker = el.querySelector<HTMLDivElement>('[data-canvas-flag]')!
    expect(marker.getAttribute('data-picked')).toBe('false')
    expect(marker.querySelector('.topo-flag-marker-shadow')).not.toBeNull()
    expect(marker.querySelector('.topo-flag-marker-lift')).not.toBeNull()
    act(() => {
      marker.dispatchEvent(pointer('pointerdown', 20, 30))
    })
    expect(marker.getAttribute('data-picked')).toBe('true')
    expect(marker.classList.contains('is-picked')).toBe(true)
    act(() => {
      marker.dispatchEvent(pointer('pointermove', 80, 90))
      marker.dispatchEvent(pointer('pointerup', 80, 90))
    })
    expect(onChange).toHaveBeenCalledWith({ x: 81, y: 91 })
    expect(marker.getAttribute('data-picked')).toBe('false')
    expect(marker.classList.contains('is-picked')).toBe(false)
  })
})

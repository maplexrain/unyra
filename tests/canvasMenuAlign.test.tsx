// @vitest-environment happy-dom
/**
 * Where the topology's right-click menu lands: the menu is `absolute` inside the canvas container, so coordinates must be **container-internal coordinates**.
 *
 * There were two historical pitfalls:
 * 1. Using clientX/clientY directly as the `fixed` left/top — if any ancestor layer translates or scales,
 *    the menu leaves the cursor (in production it was 90px low and 50px off);
 * 2. Switching to a portal plus measure-then-compensate approach — the menu stopped showing at all (zero-size wrapper + brittle measurement rounds).
 *
 * Current rule: the caller (canvasPointer.onContextMenu) converts to container-internal coordinates via clientToLocal,
 * and the component applies only one absolute. This guards both: the conversion itself is correct (including ancestor scaling),
 * and the component is no longer mounted on body.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CanvasMenu } from '../src/components/learn/structure/CanvasMenu'
import { clientToLocal, dropAnchorAt } from '../src/components/learn/structure/canvasCoords'
import type { CardView } from '../src/components/learn/structure/structureView'
import type { MenuState } from '../src/components/learn/structure/canvasTypes'

class FakeResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const originalRect = Element.prototype.getBoundingClientRect

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

beforeEach(() => {
  ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver
})

afterEach(() => {
  Element.prototype.getBoundingClientRect = originalRect
  document.body.innerHTML = ''
})

const card = { uuid: 'n1', kind: 'note', title: '便条', x: 0, y: 0, w: 200, h: 100 } as unknown as CardView
const noop = () => {}

function render(menu: MenuState) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  return act(async () => {
    root.render(
      createElement(CanvasMenu, {
        menu,
        menuCard: card,
        menuText: '',
        setMenuText: noop,
        menuTitleText: '',
        setMenuTitleText: noop,
        menuFileKind: 'local',
        setMenuFileKind: noop,
        setMenu: noop,
        removeNode: noop,
        report: () => false,
        saveNote: noop,
        saveRename: noop,
        clearProjCache: noop,
      }),
    )
  })
}

describe('拓扑图右键菜单的落点', () => {
  it('容器内部坐标：菜单左上角就摆在给它的点上（absolute，不再走 portal）', async () => {
    await render({ x: 250, y: 308, uuid: 'n1', mode: 'actions' })
    const el = document.body.querySelector('[data-menu]') as HTMLElement | null
    expect(el).toBeTruthy()
    expect(el?.style.left).toBe('250px')
    expect(el?.style.top).toBe('308px')
    // Grows in its rendering parent node (the canvas container), not moved to body
    expect(el?.parentElement).not.toBe(document.body)
  })

  it('靠右的菜单位置收进容器；靠下则给出可滚动的高度', async () => {
    await render({ x: 900, y: 300, w: 800, h: 420, uuid: 'n1', mode: 'actions' })
    const el = document.body.querySelector('[data-menu]') as HTMLElement | null
    // 800 - 168 - 8 = 624
    expect(el?.style.left).toBe('624px')
    expect(el?.style.maxHeight).toBe('160px')
    expect(el?.style.overflowY).toBe('auto')
  })
})

describe('clientToLocal：视口坐标 → 容器内部坐标', () => {
  it('减掉容器原点', () => {
    Element.prototype.getBoundingClientRect = () =>
      ({ left: 50, top: 92, width: 800, height: 600, right: 850, bottom: 692, x: 50, y: 92, toJSON() {} }) as DOMRect
    const el = { getBoundingClientRect: () => Element.prototype.getBoundingClientRect(), offsetWidth: 800, offsetHeight: 600 } as unknown as HTMLElement
    expect(clientToLocal(el, 300, 400)).toEqual({ x: 250, y: 308 })
  })

  it('祖先带缩放时除掉比例（视觉尺寸 ÷ 布局尺寸）', () => {
    Element.prototype.getBoundingClientRect = () =>
      ({ left: 100, top: 40, width: 1200, height: 900, right: 1300, bottom: 940, x: 100, y: 40, toJSON() {} }) as DOMRect
    // Layout 800×600, visual 1200×900 → scale 1.5
    const el = { getBoundingClientRect: () => Element.prototype.getBoundingClientRect(), offsetWidth: 800, offsetHeight: 600 } as unknown as HTMLElement
    expect(clientToLocal(el, 400, 340)).toEqual({ x: 200, y: 200 })
  })
})

describe('dropAnchorAt：从列表拖出来的卡落在拖影的位置上', () => {
  it('指针当中心，卡左上角回退半个卡宽 / 半个卡高', () => {
    expect(dropAnchorAt({ x: 500, y: 400 }, 208, 142)).toEqual({ x: 396, y: 329 })
  })
})

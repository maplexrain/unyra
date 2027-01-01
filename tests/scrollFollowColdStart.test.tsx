// @vitest-environment happy-dom
import { StrictMode, act, createElement, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { useScrollFollow } from '../src/components/agent/panel/useScrollFollow'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const roots: Array<ReturnType<typeof createRoot>> = []
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
  document.body.innerHTML = ''
})

function Harness({ scrollTop, scrollHeight = 1200, clientHeight = 400 }: { scrollTop: number; scrollHeight?: number; clientHeight?: number }) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const msgRefs = useRef(new Map<string, HTMLDivElement>())
  const railAnchorsRef = useRef<{ id: string; top: number }[]>([])
  const { pinned, restoreFollow, onScroll } = useScrollFollow(
    [],
    { scrollRef, rootRef, msgRefs, railAnchorsRef },
    () => {},
  )
  const moveUpSlightly = () => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = 700
    onScroll()
  }
  return createElement(
    'div',
    { ref: rootRef },
    createElement('button', { 'data-move-up': '', onClick: moveUpSlightly }, 'up'),
    createElement(
      'div',
      {
        ref: (el: HTMLDivElement | null) => {
          scrollRef.current = el
          if (el && !el.dataset.init) {
            el.dataset.init = '1'
            Object.defineProperty(el, 'scrollHeight', { value: scrollHeight, configurable: true })
            Object.defineProperty(el, 'clientHeight', { value: clientHeight, configurable: true })
            Object.defineProperty(el, 'scrollTop', { value: scrollTop, writable: true, configurable: true })
            el.scrollTo = ((arg: ScrollToOptions | number) => {
              el.scrollTop = typeof arg === 'number' ? arg : (arg.top ?? el.scrollHeight)
            }) as typeof el.scrollTo
          }
        },
        onScroll,
      },
      createElement('button', { 'data-follow-latest': '', disabled: pinned, onClick: pinned ? undefined : restoreFollow }, 'bottom'),
    ),
  )
}

describe('消息列表冷启动时的贴底状态', () => {
  it('首次挂载时下面还有内容，应立即进入未贴底状态并显示可用的回到底部按钮', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push(root)
    act(() => {
      root.render(createElement(Harness, { scrollTop: 0 }))
    })
    const button = host.querySelector<HTMLButtonElement>('[data-follow-latest]')
    expect(button).not.toBeNull()
    expect(button?.disabled).toBe(false)
    act(() => button!.click())
    expect(host.querySelector<HTMLButtonElement>('[data-follow-latest]')?.disabled).toBe(true)
  })

  it('首次挂载时已经在底部，则保持贴底且按钮为禁用态', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push(root)
    act(() => {
      root.render(createElement(Harness, { scrollTop: 800 }))
    })
    const button = host.querySelector<HTMLButtonElement>('[data-follow-latest]')
    expect(button).not.toBeNull()
    expect(button?.disabled).toBe(true)
  })

  it('向上小幅滚动后没有越过滚轮阈值，几何校验也应启用回到底部按钮', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push(root)
    act(() => {
      root.render(createElement(Harness, { scrollTop: 800 }))
    })
    expect(host.querySelector<HTMLButtonElement>('[data-follow-latest]')?.disabled).toBe(true)
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-move-up]')!.click()
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 260))
    })
    expect(host.querySelector<HTMLButtonElement>('[data-follow-latest]')?.disabled).toBe(false)
  })
})

function StrictHarness() {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const msgRefs = useRef(new Map<string, HTMLDivElement>())
  const railAnchorsRef = useRef<{ id: string; top: number }[]>([])
  const { stickToBottom } = useScrollFollow(
    [],
    { scrollRef, rootRef, msgRefs, railAnchorsRef },
    () => {},
  )
  // First effect pass schedules glide; StrictMode cancels it in cleanup and replays effects on the same instance
  useEffect(() => {
    stickToBottom()
  }, [])
  const grow = () => {
    const el = scrollRef.current
    if (!el) return
    Object.defineProperty(el, 'scrollHeight', { value: 900, configurable: true })
    stickToBottom()
  }
  return createElement(
    'div',
    { ref: rootRef },
    createElement('button', { 'data-grow': '', onClick: grow }, 'grow'),
    createElement('div', {
      'data-scroll': '',
      ref: (el: HTMLDivElement | null) => {
        scrollRef.current = el
        if (el && !el.dataset.init) {
          el.dataset.init = '1'
          Object.defineProperty(el, 'scrollHeight', { value: 400, configurable: true })
          Object.defineProperty(el, 'clientHeight', { value: 400, configurable: true })
          Object.defineProperty(el, 'scrollTop', { value: 0, writable: true, configurable: true })
        }
      },
    }),
  )
}

describe('StrictMode 重放 effect 后的贴底跟随', () => {
  it('清理阶段取消动画帧后必须清空句柄，否则内容增长时会永远停止自动滚动', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push(root)
    act(() => {
      root.render(createElement(StrictMode, null, createElement(StrictHarness)))
    })
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-grow]')!.click()
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 120))
    })
    const el = host.querySelector<HTMLDivElement>('[data-scroll]')!
    expect(el.scrollTop).toBeGreaterThan(0)
  })
})

function PreviewPauseHarness() {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const msgRefs = useRef(new Map<string, HTMLDivElement>())
  const railAnchorsRef = useRef<{ id: string; top: number }[]>([])
  const { stickToBottom } = useScrollFollow(
    [],
    { scrollRef, rootRef, msgRefs, railAnchorsRef },
    () => {},
  )
  const grow = () => {
    const el = scrollRef.current
    if (!el) return
    Object.defineProperty(el, 'scrollHeight', { value: 900, configurable: true })
    stickToBottom()
  }
  const markOpen = (open: boolean) => {
    const el = scrollRef.current
    const reveal = el?.querySelector('[data-delivery-preview-reveal]')
    reveal?.setAttribute('data-open', open ? '1' : '0')
  }
  return createElement(
    'div',
    { ref: rootRef },
    createElement('button', { 'data-grow': '', onClick: grow }, 'grow'),
    createElement('button', { 'data-close-preview': '', onClick: () => markOpen(false) }, 'close'),
    createElement(
      'div',
      {
        'data-scroll': '',
        ref: (el: HTMLDivElement | null) => {
          scrollRef.current = el
          if (el && !el.dataset.init) {
            el.dataset.init = '1'
            Object.defineProperty(el, 'scrollHeight', { value: 400, configurable: true })
            Object.defineProperty(el, 'clientHeight', { value: 400, configurable: true })
            Object.defineProperty(el, 'scrollTop', { value: 0, writable: true, configurable: true })
          }
        },
      },
      createElement('div', { 'data-delivery-preview-reveal': '', 'data-open': '1' }),
    ),
  )
}

describe('消息内预览打开期间暂停自动贴底', () => {
  it('预览打开时不 glide 把卡片顶出视口，关闭后恢复贴底', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push(root)
    act(() => {
      root.render(createElement(PreviewPauseHarness))
    })
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-grow]')!.click()
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 120))
    })
    const el = host.querySelector<HTMLDivElement>('[data-scroll]')!
    expect(el.scrollTop).toBe(0)
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-close-preview]')!.click()
    })
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-grow]')!.click()
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 120))
    })
    expect(el.scrollTop).toBeGreaterThan(0)
  })
})

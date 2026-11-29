// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { MessageCardStack } from '../src/components/agent/panel/MessageCardStack'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function mount() {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const items = Array.from({ length: 3 }, (_, i) => ({
    id: `m${i + 1}`,
    timeLabel: '00:0' + (i + 1),
    node: createElement('span', null, `正文${i + 1}`),
  }))
  act(() => root.render(createElement(MessageCardStack, { items })))
  return { host, root }
}

it('切换下一条时旧顶卡仍在最上层，不会让新卡反过来盖住', () => {
  const { host, root } = mount()
  const next = [...host.querySelectorAll('button')].find((b) => b.title.includes('下一条'))!
  act(() => next.click())

  const outgoing = host.querySelector<HTMLElement>('[data-message-id="m3"]')!
  const incoming = host.querySelector<HTMLElement>('[data-message-id="m1"]')!
  expect(Number(outgoing.style.zIndex)).toBeGreaterThan(Number(incoming.style.zIndex))
  expect(Number(incoming.style.zIndex)).toBeLessThan(70)
  act(() => root.unmount())
})

it('上一条让新顶卡从左侧滑入，旧顶卡留在下面', () => {
  const { host, root } = mount()
  const prev = [...host.querySelectorAll('button')].find((b) => b.title.includes('上一条'))!
  act(() => prev.click())

  const incoming = host.querySelector<HTMLElement>('[data-message-id="m2"]')!
  const outgoing = host.querySelector<HTMLElement>('[data-message-id="m3"]')!
  expect(Number(incoming.style.zIndex)).toBeGreaterThan(Number(outgoing.style.zIndex))
  expect(incoming.style.transform).toMatch(/translate3d\(-/)
  act(() => root.unmount())
})

it('下一条让旧顶卡向左滑出，不从底卡那边反向进场', () => {
  const frames: FrameRequestCallback[] = []
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.push(cb)
    return frames.length
  })
  vi.stubGlobal('cancelAnimationFrame', () => {})
  const { host, root } = mount()
  let now = performance.now()
  const tick = () => {
    now += 16
    const batch = frames.splice(0)
    act(() => batch.forEach((cb) => cb(now)))
  }
  tick()
  const next = [...host.querySelectorAll('button')].find((b) => b.title.includes('下一条'))!
  act(() => next.click())
  tick()

  const outgoing = host.querySelector<HTMLElement>('[data-message-id="m3"]')!
  const x = Number(outgoing.style.transform.match(/translate3d\(([-\d.]+)px/)?.[1])
  expect(x).toBeLessThan(-0.1)
  act(() => root.unmount())
})

it('01 在最上面时，牌堆顺序必须是 01 → 02 → 03', () => {
  const { host, root } = mount()
  const first = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
    b.textContent?.includes('01'),
  )!
  act(() => first.click())

  const deck = host.querySelector<HTMLElement>('[data-message-stack] > div:nth-child(2)')!
  const order = [...deck.querySelectorAll<HTMLElement>('[data-message-id]')].map((el) =>
    el.getAttribute('data-message-id'),
  )
  expect(order).toEqual(['m1', 'm2', 'm3'])
  const tops = [...deck.querySelectorAll<HTMLElement>('[data-message-id]')].map(
    (el) => el.style.top,
  )
  expect(tops).toEqual(['20px', '10px', '0px'])
  act(() => root.unmount())
})

it('01 在最上面时，z 层级也必须按 01 → 02 → 03 排', () => {
  const frames: FrameRequestCallback[] = []
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.push(cb)
    return frames.length
  })
  vi.stubGlobal('cancelAnimationFrame', () => {})
  const { host, root } = mount()
  let now = performance.now()
  const tick = () => {
    now += 16
    const batch = frames.splice(0)
    act(() => batch.forEach((cb) => cb(now)))
  }
  for (let i = 0; i < 80; i += 1) tick()

  const first = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
    b.textContent?.includes('01'),
  )!
  act(() => first.click())
  for (let i = 0; i < 80; i += 1) tick()

  const z = (id: string) =>
    Number(host.querySelector<HTMLElement>(`[data-message-id="${id}"]`)!.style.zIndex)
  expect(z('m1')).toBeGreaterThan(z('m2'))
  expect(z('m2')).toBeGreaterThan(z('m3'))
  act(() => root.unmount())
})

it('展开后释放折叠牌堆的固定高度，卡片恢复自然占位', () => {
  const { host, root } = mount()
  const deck = host.querySelector<HTMLElement>('[data-message-stack] > div:nth-child(2)')!
  deck.style.height = '120px'

  const expand = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('展开全部'))!
  act(() => expand.click())

  const expanded = host.querySelector<HTMLElement>('[data-message-stack] > div:nth-child(2)')!
  expect(expanded).not.toBe(deck)
  expect(expanded.style.height).toBe('auto')
  expect(host.querySelectorAll('[data-message-card="expanded"]')).toHaveLength(3)
  expect(expanded.className).toContain('moji-expanded-stack')
  const order = [...expanded.querySelectorAll<HTMLElement>('[data-message-id]')].map((el) =>
    el.getAttribute('data-message-id'),
  )
  expect(order).toEqual(['m1', 'm2', 'm3'])
  act(() => root.unmount())
})

it('展开时卡片从牌堆原位平移到消息顺序槽位，逐张接力，不做透明度闪现', () => {
  const frames: FrameRequestCallback[] = []
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.push(cb)
    return frames.length
  })
  vi.stubGlobal('cancelAnimationFrame', () => {})
  const rect = (top: number) =>
    ({ left: 0, top, right: 450, bottom: top + 80, width: 450, height: 80, x: 0, y: top }) as DOMRect
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const card = this.dataset.messageCard
    if (card === 'expanded') {
      const index = Number(this.dataset.messageId?.slice(1) ?? 1) - 1
      return rect(index * 100)
    }
    if (card === 'front' || card === 'back') {
      return rect((3 - 1 - Number(this.dataset.messageDepth ?? 0)) * 10)
    }
    return rect(0)
  })

  const { host, root } = mount()
  frames.splice(0)
  const expand = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('展开全部'))!
  act(() => expand.click())

  const card = (id: string) => host.querySelector<HTMLElement>(`[data-message-id="${id}"]`)!
  expect(card('m1').style.translate).toBe('0px 10px')
  expect(card('m2').style.translate).toBe('0px -100px')
  expect(card('m3').style.translate).toBe('0px -180px')
  expect(card('m1').style.opacity).toBe('')

  act(() => frames.splice(0).forEach((cb) => cb(performance.now())))
  expect(card('m1').style.transition).toContain('translate 320ms')
  expect(card('m1').style.transition).toContain('0ms')
  expect(card('m2').style.transition).toContain('70ms')
  expect(card('m3').style.transition).toContain('140ms')

  act(() => root.unmount())
})

it('收起时卡片按倒序从展开槽位平移回牌堆，不做透明度闪现', () => {
  const frames: FrameRequestCallback[] = []
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.push(cb)
    return frames.length
  })
  vi.stubGlobal('cancelAnimationFrame', () => {})
  const rect = (top: number) =>
    ({ left: 0, top, right: 450, bottom: top + 80, width: 450, height: 80, x: 0, y: top }) as DOMRect
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const card = this.dataset.messageCard
    if (card === 'expanded') {
      const index = Number(this.dataset.messageId?.slice(1) ?? 1) - 1
      return rect(index * 100)
    }
    if (card === 'front' || card === 'back') {
      return rect((3 - 1 - Number(this.dataset.messageDepth ?? 0)) * 10)
    }
    return rect(0)
  })

  const { host, root } = mount()
  frames.splice(0)
  const button = () =>
    [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('展开全部')) ??
    [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('收起到最新'))!
  act(() => button().click())
  frames.splice(0)
  act(() => button().click())

  const card = (id: string) => host.querySelector<HTMLElement>(`[data-message-id="${id}"]`)!
  expect(card('m1').style.translate).toBe('0px -10px')
  expect(card('m2').style.translate).toBe('0px 100px')
  expect(card('m3').style.translate).toBe('0px 180px')

  act(() => frames.splice(0).forEach((cb) => cb(performance.now())))
  expect(card('m1').style.transition).toContain('140ms')
  expect(card('m2').style.transition).toContain('70ms')
  expect(card('m3').style.transition).toContain('0ms')

  act(() => root.unmount())
})

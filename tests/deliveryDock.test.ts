// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { LearnStore } from '../src/learn/types'
import type { NodeRecord } from '../src/learn/v4/types'
import type { DeliveryRecord } from '../src/agent/delivery'
import { emptyLearnStore } from '../src/learn/store/empty'
import { setLiveLearnStore } from '../src/learn/store/live'
import { refreshStorageRoot, setUserScope } from '../src/lib/storage'
import { DeliveryBlock } from '../src/components/agent/panel/DeliveryBlock'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

function fixtureStore(): LearnStore {
  const now = 0
  const doc = (id: string, title: string, goalId: string): NodeRecord<'doc'> => ({
    id,
    title,
    goalId,
    kind: 'doc',
    createdAt: now,
    updatedAt: now,
    data: { teaching: '', description: '', status: 'learning', annotationIds: [], origin: 'user' },
  })
  const nodes: Record<string, NodeRecord> = {
    gA: doc('rootA', '高等数学', 'gA'),
    childA: doc('childA', '极限', 'gA'),
  }
  return {
    ...emptyLearnStore(),
    nodes,
    edges: [{ from: 'rootA', to: 'childA', createdAt: 0 }],
    goals: [
      { id: 'gA', title: '高等数学', rootNodeId: 'rootA', question: '高等数学', createdAt: 0, updatedAt: 0 },
    ],
    activeGoalId: 'gA',
  }
}

const win = window as unknown as { mojiNative?: unknown }
const initialNative = win.mojiNative

async function mockStorage() {
  win.mojiNative = {
    storage: { info: async () => ({ root: 'C:/data' }) },
    files: {
      stat: vi.fn(async () => ({
        ok: true,
        exists: true,
        stat: { exists: true, isDirectory: false, isFile: true, size: 12, mtimeMs: 0, ctimeMs: 0 },
      })),
    },
  }
  setUserScope('u1')
  await refreshStorageRoot()
}

afterEach(() => {
  vi.restoreAllMocks()
  setLiveLearnStore(null)
  setUserScope(null)
  win.mojiNative = initialNative
})

const delivery: DeliveryRecord = {
  files: [
    { path: '@docs/childA', action: 'created', note: '教学文档' },
    { path: '@files/two.md', action: 'updated', title: '第二份文档', note: '第二份' },
  ],
  sources: [{ title: '官方文档', url: 'https://example.com/spec' }],
}

async function renderBlock(blockDelivery: DeliveryRecord = delivery) {
  await mockStorage()
  setLiveLearnStore(fixtureStore())
  const host = document.createElement('div')
  const root = createRoot(host)
  await act(async () => {
    root.render(
      React.createElement(
        'div',
        { 'data-chat-panel': '' },
        React.createElement(
          'div',
          { 'data-role-bubble': '' },
          React.createElement(DeliveryBlock, { delivery: blockDelivery, goalId: 'gA' }),
        ),
      ),
    )
  })
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
  return { host, root }
}

describe('消息内预览的飞入式交付切换列表 (Delivery dock)', () => {
  it('展开预览时交付项飞出成消息列表外的垂直列表，点击列表项可直接切换预览，收起按钮让列表收回', async () => {
    const { host, root } = await renderBlock()
    const rows = host.querySelectorAll<HTMLButtonElement>('[data-delivery-row="1"]')
    expect(rows).toHaveLength(2)

    await act(async () => {
      rows[0].click()
    })

    const dock = document.querySelector<HTMLElement>('[data-delivery-dock="1"]')
    expect(dock).toBeTruthy()
    // Portal lives outside the message content so the flight path is not clipped by the list.
    expect(host.contains(dock!)).toBe(false)
    expect(dock!.getAttribute('data-open')).toBe('1')
    // The original ledger in the bubble collapses while its items live in the left dock.
    expect(host.querySelector<HTMLElement>('[data-delivery-ledger-reveal="1"]')?.getAttribute('data-open')).toBe('0')
    // Deliverables and sources are separated into their own groups.
    expect(dock!.querySelector('[data-delivery-dock-head="file"]')?.textContent).toContain('本轮交付')
    expect(dock!.querySelector('[data-delivery-dock-group-head="source"]')?.textContent).toContain('参考来源')
    // The temporary tuning slider has been removed now that the duration is fixed.
    expect(dock!.querySelector('[data-delivery-dock-tune]')).toBeNull()

    const items = [...document.querySelectorAll<HTMLButtonElement>('[data-delivery-dock-item]')]
    expect(items.map((el) => el.getAttribute('data-delivery-dock-item'))).toEqual([
      '@docs/childA',
      '@files/two.md',
      'source:https://example.com/spec',
    ])
    expect(items.map((el) => el.textContent)).toEqual(['极限', '第二份文档', '官方文档'])
    expect(items[0].getAttribute('data-active')).toBe('1')
    // Each item keeps its own type icon (file kind icon / site favicon).
    expect(items[0].querySelector('[data-delivery-icon] svg')).toBeTruthy()

    // Clicking another dock item swaps the in-bubble preview without closing the dock.
    await act(async () => {
      items[1].click()
    })
    expect(host.querySelector('[data-delivery-preview]')?.getAttribute('data-delivery-preview-path')).toBe(
      'C:/data/users/u1/goals/gA/files/two.md',
    )
    expect(document.querySelector('[data-delivery-dock="1"]')?.getAttribute('data-open')).toBe('1')
    expect(
      document.querySelector('[data-delivery-dock-item="@files/two.md"]')?.getAttribute('data-active'),
    ).toBe('1')

    // Web sources are in the same rail and can be switched to as well.
    await act(async () => {
      document
        .querySelector<HTMLButtonElement>('[data-delivery-dock-item="source:https://example.com/spec"]')!
        .click()
    })
    expect(host.querySelector('[data-delivery-preview="web"]')?.textContent).toContain('官方文档')
    expect(document.querySelector('[data-delivery-dock="1"]')?.getAttribute('data-open')).toBe('1')

    // Clicking the active item keeps it open rather than collapsing the preview.
    await act(async () => {
      document
        .querySelector<HTMLButtonElement>('[data-delivery-dock-item="source:https://example.com/spec"]')!
        .click()
    })
    expect(host.querySelector('[data-delivery-preview="web"]')).toBeTruthy()

    // The dock's own close button collapses the preview and plays the recall animation.
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-delivery-dock-close="1"]')!.click()
    })
    expect(host.querySelector('[data-delivery-preview-reveal]')?.getAttribute('data-open')).toBe('0')
    expect(document.querySelector('[data-delivery-dock="1"]')?.getAttribute('data-open')).toBe('0')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 750))
    })
    expect(host.querySelector('[data-delivery-preview]')).toBeNull()
    expect(document.querySelector('[data-delivery-dock="1"]')).toBeNull()
    expect(host.querySelector<HTMLElement>('[data-delivery-ledger-reveal="1"]')?.getAttribute('data-open')).toBe('1')

    await act(async () => {
      root.unmount()
    })
  })

  it('落地前不预留列表占位：列表背景随交付项逐项落地生长，来源分组随首个来源落地显现', async () => {
    const { host, root } = await renderBlock()
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-delivery-row="1"]')!.click()
    })

    const dock = document.querySelector<HTMLElement>('[data-delivery-dock="1"]')!
    const backdrop = dock.querySelector<HTMLElement>('[data-delivery-dock-backdrop="1"]')!
    const items = [...dock.querySelectorAll<HTMLButtonElement>('[data-delivery-dock-item]')]
    expect(items).toHaveLength(3)
    expect(items.every((el) => el.getAttribute('data-arrived') === '0')).toBe(true)
    expect(dock.querySelector('[data-delivery-dock-group-head="source"]')?.getAttribute('data-dock-source-visual')).toBe('0')
    const initialHeight = Number.parseFloat(backdrop.style.height)
    expect(initialHeight).toBeGreaterThan(0)

    // First item starts landing around 160ms (300ms flight minus 140ms backdrop lead).
    await act(async () => {
      await new Promise((r) => setTimeout(r, 200))
    })
    expect(items[0].getAttribute('data-arrived')).toBe('1')
    expect(items[1].getAttribute('data-arrived')).toBe('0')
    const afterFirst = Number.parseFloat(backdrop.style.height)
    expect(afterFirst).toBeGreaterThan(initialHeight)

    await act(async () => {
      await new Promise((r) => setTimeout(r, 300))
    })
    expect(items.every((el) => el.getAttribute('data-arrived') === '1')).toBe(true)
    expect(dock.querySelector('[data-delivery-dock-group-head="source"]')?.getAttribute('data-dock-source-visual')).toBe('1')
    expect(Number.parseFloat(backdrop.style.height)).toBeGreaterThan(afterFirst)

    await act(async () => {
      root.unmount()
    })
  })

  it('飞回时原位交付项按各自落地时间逐条出现，而不是最后瞬间一起恢复', async () => {
    const { host, root } = await renderBlock()
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-delivery-row="1"]')!.click()
    })

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await act(async () => {
        document.querySelector<HTMLButtonElement>('[data-delivery-dock-close="1"]')!.click()
      })

      const reveal = host.querySelector<HTMLElement>('[data-delivery-ledger-reveal="1"]')!
      const fileRow = (key: string) =>
        host.querySelector<HTMLElement>(`[data-delivery-key="${key}"]`)!.closest('li')!
      const sourceRow = () => host.querySelector<HTMLElement>('[data-delivery-source="1"]')!.closest('li')!
      expect(reveal.getAttribute('data-returning')).toBe('1')
      expect(reveal.getAttribute('data-has-returned')).toBe('0')

      // Return flights run in reverse order: source @300ms, second file @400ms, first file @500ms.
      await act(async () => {
        vi.advanceTimersByTime(330)
      })
      expect(reveal.getAttribute('data-has-returned')).toBe('1')
      expect(sourceRow().getAttribute('data-delivery-return-visible')).toBe('1')
      expect(fileRow('@docs/childA').getAttribute('data-delivery-return-hidden')).toBe('1')
      expect(fileRow('@files/two.md').getAttribute('data-delivery-return-hidden')).toBe('1')

      await act(async () => {
        vi.advanceTimersByTime(100)
      })
      expect(fileRow('@files/two.md').getAttribute('data-delivery-return-visible')).toBe('1')
      expect(fileRow('@docs/childA').getAttribute('data-delivery-return-hidden')).toBe('1')

      await act(async () => {
        vi.advanceTimersByTime(100)
      })
      expect(fileRow('@docs/childA').getAttribute('data-delivery-return-visible')).toBe('1')
      expect(fileRow('@files/two.md').getAttribute('data-delivery-return-visible')).toBe('1')
    } finally {
      vi.useRealTimers()
    }

    await act(async () => {
      root.unmount()
    })
  })

  it('展开时逐项从源交付行飞向左侧列表，收起时反向飞回（WAAPI 关键帧）', async () => {
    const makeRect = (left: number, top: number, width: number, height: number) =>
      ({
        x: left,
        y: top,
        left,
        top,
        right: left + width,
        bottom: top + height,
        width,
        height,
        toJSON: () => ({}),
      }) as DOMRect
    const keys = ['@docs/childA', '@files/two.md', 'source:https://example.com/spec']
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.hasAttribute('data-delivery-key')) {
          const index = Math.max(0, keys.indexOf(this.getAttribute('data-delivery-key') ?? ''))
          return makeRect(900, 420 + index * 22, 280, 20)
        }
        if (this.hasAttribute('data-delivery-dock-item')) {
          const index = Math.max(0, keys.indexOf(this.getAttribute('data-delivery-dock-item') ?? ''))
          return makeRect(136, 360 + index * 38, 220, 34)
        }
        if (this.classList.contains('delivery-dock-shell')) return makeRect(136, 330, 240, 180)
        if (this.hasAttribute('data-chat-panel')) return makeRect(0, 0, 1024, 800)
        if (this.hasAttribute('data-role-bubble')) return makeRect(400, 0, 450, 800)
        if (this.hasAttribute('data-delivery-preview')) return makeRect(400, 240, 600, 400)
        return makeRect(0, 0, 0, 0)
      })
    const animateSpy = vi.spyOn(HTMLElement.prototype, 'animate')

    const { host, root } = await renderBlock()
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-delivery-row="1"]')!.click()
    })

    const enterCalls = animateSpy.mock.calls.filter(
      ([frames, options]) =>
        Array.isArray(frames) && frames.length === 5 && (options as KeyframeAnimationOptions)?.duration === 300,
    )
    expect(enterCalls).toHaveLength(3)
    // Items launch in list order, one after another, each flying for 300ms.
    expect(
      enterCalls.map(([, options]) => (options as KeyframeAnimationOptions).delay),
    ).toEqual([0, 100, 200])
    const firstFrame = (enterCalls[0][0] as Keyframe[])[0]
    expect(String(firstFrame.transform)).toContain('translate(794px, 53px)')
    expect(firstFrame.opacity).toBe(0)
    // The dock sits outside the message card's left edge, not over the expanded preview, and is
    // centred on the preview window then lifted 80px: 240 + 400 / 2 - 80 = 360.
    const dock = document.querySelector<HTMLElement>('[data-delivery-dock="1"]')!
    expect(dock.style.left).toBe('136px')
    expect(dock.style.top).toBe('360px')
    expect(dock.style.transform).toBe('translateY(-50%)')

    await act(async () => {
      document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
      document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    const leaveCalls = animateSpy.mock.calls.filter(
      ([frames, options]) =>
        Array.isArray(frames) && frames.length === 4 && (options as KeyframeAnimationOptions)?.duration === 300,
    )
    expect(leaveCalls).toHaveLength(3)
    // Return flight runs in reverse order so the last item to land leaves first.
    expect(
      leaveCalls.map(([, options]) => (options as KeyframeAnimationOptions).delay),
    ).toEqual([200, 100, 0])
    const lastFrame = (leaveCalls[0][0] as Keyframe[])[3]
    expect(String(lastFrame.transform)).toContain('translate(794px, 53px)')
    expect(lastFrame.opacity).toBe(0)

    await act(async () => {
      root.unmount()
    })
    rectSpy.mockRestore()
    animateSpy.mockRestore()
  })

  it('预览滚出面板上方时，交付列表仍被夹在聊天面板内部', async () => {
    const makeRect = (left: number, top: number, width: number, height: number) =>
      ({
        x: left,
        y: top,
        left,
        top,
        right: left + width,
        bottom: top + height,
        width,
        height,
        toJSON: () => ({}),
      }) as DOMRect
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.hasAttribute('data-chat-panel')) return makeRect(0, 0, 1024, 800)
        if (this.hasAttribute('data-role-bubble')) return makeRect(300, 0, 600, 800)
        // The preview has been scrolled above the panel; its centre is off-screen.
        if (this.hasAttribute('data-delivery-preview')) return makeRect(300, -300, 600, 400)
        return makeRect(0, 0, 0, 0)
      })

    const { host, root } = await renderBlock()
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-delivery-row="1"]')!.click()
    })

    const dock = document.querySelector<HTMLElement>('[data-delivery-dock="1"]')!
    // Clamped to the panel's top inset (12px) plus half of the minimum rail height (36px).
    expect(dock.style.top).toBe('48px')
    // The rail only gets the room above/below that clamped centre.
    expect(dock.style.maxHeight).toBe('72px')

    await act(async () => {
      root.unmount()
    })
    rectSpy.mockRestore()
  })

  it('点击气泡外部收起预览时列表也一并收回，点击列表本身不会误触外部收起', async () => {
    const { host, root } = await renderBlock()
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-delivery-row="1"]')!.click()
    })
    const item = document.querySelector<HTMLButtonElement>('[data-delivery-dock-item="@files/two.md"]')!
    expect(item).toBeTruthy()

    // A full pointerdown + click sequence on the dock must not count as an outside click.
    await act(async () => {
      item.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
      item.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(document.querySelector('[data-delivery-dock="1"]')?.getAttribute('data-open')).toBe('1')
    expect(document.querySelector('[data-delivery-dock-item="@files/two.md"]')?.getAttribute('data-active')).toBe('1')

    await act(async () => {
      document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
      document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(document.querySelector('[data-delivery-dock="1"]')?.getAttribute('data-open')).toBe('0')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 750))
    })
    expect(host.querySelector('[data-delivery-preview]')).toBeNull()
    expect(document.querySelector('[data-delivery-dock="1"]')).toBeNull()

    await act(async () => {
      root.unmount()
    })
  })
})
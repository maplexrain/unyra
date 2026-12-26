// @vitest-environment happy-dom
/**
 * A page the agent closes **while it is expanded** must fold back on its own.
 *
 * The expanded state is what widens the message column to 1000px and folds the composer away
 * (`:has([data-web-page-expanded='true'])` in delivery-preview.css). A dead card that kept that
 * attribute left the conversation stuck in reading mode around a black placeholder band.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { ChannelMessage } from '../src/agent/types'
import type { LearnStore } from '../src/learn/types'
import { setLiveLearnStore, setLiveLearnUpdater } from '../src/learn/store/live'
import { clearEmbeddedWebPages } from '../src/learn/web/embeddedWebPages'
import { closeWebPageInstance, openWebPageMessage } from '../src/learn/web/webPageMessages'
import { resetBrowserControl } from '../src/learn/web/browserControl'
import { WebPageMessageCard } from '../src/components/agent/panel/webPageMessage'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const CONV = 'cv:tutor:g1'
let store: LearnStore
let host: HTMLDivElement
let root: ReturnType<typeof createRoot> | null = null

function messageOf(): ChannelMessage {
  return (store.conversations.find((c) => c.id === CONV)?.channels ?? [])[0] as ChannelMessage
}

async function paint(message: ChannelMessage): Promise<void> {
  await act(async () => {
    root?.render(React.createElement(WebPageMessageCard, { message }))
  })
}

beforeEach(() => {
  store = {
    docArea: { layout: {} as never, groups: [], focus: null },
    conversations: [{ id: CONV, goalId: 'g1', messages: [], channels: [], createdAt: 1, updatedAt: 1 }],
  } as unknown as LearnStore
  setLiveLearnStore(store)
  setLiveLearnUpdater((fn) => {
    store = fn(store)
    setLiveLearnStore(store)
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  if (root) act(() => root?.unmount())
  root = null
  host.remove()
  clearEmbeddedWebPages()
  resetBrowserControl()
  setLiveLearnUpdater(null)
  setLiveLearnStore(null)
})

describe('浏览器卡片：展开时被关闭', () => {
  it('页面关闭后自动收起：不再撑宽消息列，也不再是大画布', async () => {
    openWebPageMessage({
      scope: 'role:' + CONV,
      agentId: 'tutor',
      agentName: '导师兔',
      url: 'https://example.com/a',
      tabId: 'w:a',
    })
    await paint(messageOf())

    const bubble = () => host.querySelector('[data-web-page-bubble]') as HTMLElement
    const canvas = () => host.querySelector('[data-web-page-canvas]') as HTMLElement
    expect(bubble().getAttribute('data-web-page-expanded')).toBe('false')

    // The guest page is laid out at a real 1440×900 desktop viewport, then scaled down to the
    // 450px message column instead of reflowing to a phone-width page.
    const viewport = host.querySelector('[data-web-page-viewport]') as HTMLElement
    expect(viewport.style.width).toBe('1440px')
    expect(viewport.style.height).toBe('900px')
    expect(viewport.style.transform).toBe('scale(0.3125)')

    const expand = host.querySelector('[data-web-page-expand]') as HTMLElement
    await act(async () => {
      expand.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    })
    expect(bubble().getAttribute('data-web-page-expanded')).toBe('true')

    // The agent closes the page while it is open
    await act(async () => {
      closeWebPageInstance('w:a', 'data:image/jpeg;base64,AAA')
    })
    await paint(messageOf())

    expect(bubble().getAttribute('data-web-page-alive')).toBe('false')
    expect(bubble().getAttribute('data-web-page-expanded')).toBe('false')
    expect(canvas().style.height).toBe('281px')
    expect(host.querySelector('[data-web-page-expand]')).toBeNull()
  })
})
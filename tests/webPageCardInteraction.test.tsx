// @vitest-environment happy-dom
/**
 * Browser-card interaction details: the control strip is a footer, an outside press collapses the
 * expanded card, and a press on the agent-controlled canvas asks before taking control.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { ChannelMessage } from '../src/agent/types'
import type { LearnStore } from '../src/learn/types'
import { setLiveLearnStore, setLiveLearnUpdater } from '../src/learn/store/live'
import { clearEmbeddedWebPages } from '../src/learn/web/embeddedWebPages'
import { openWebPageMessage } from '../src/learn/web/webPageMessages'
import { controlOf, resetBrowserControl } from '../src/learn/web/browserControl'
import { WebPageMessageCard } from '../src/components/agent/panel/webPageMessage'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const CONV = 'cv:tutor:g1'
const SCOPE = 'role:' + CONV
let store: LearnStore
let host: HTMLDivElement
let root: ReturnType<typeof createRoot> | null = null

function messageOf(): ChannelMessage {
  return (store.conversations.find((c) => c.id === CONV)?.channels ?? [])[0] as ChannelMessage
}

async function paint(): Promise<void> {
  await act(async () => {
    root?.render(React.createElement(WebPageMessageCard, { message: messageOf() }))
  })
}

async function expand(): Promise<HTMLElement> {
  const bubble = host.querySelector('[data-web-page-bubble]') as HTMLElement
  const button = host.querySelector('[data-web-page-expand]') as HTMLElement
  await act(async () => {
    button.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
  })
  return bubble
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
  openWebPageMessage({
    scope: SCOPE,
    agentId: 'tutor',
    agentName: '导师兔',
    url: 'https://example.com/a',
    tabId: 'w:a',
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

describe('浏览器卡片交互', () => {
  it('控制条在页面底部，不在画布上方', async () => {
    await paint()
    const canvas = host.querySelector('[data-web-page-canvas]') as HTMLElement
    const control = host.querySelector('[data-web-page-control]') as HTMLElement
    expect(canvas).not.toBeNull()
    expect(control).not.toBeNull()
    // DOCUMENT_POSITION_FOLLOWING: the control strip comes after the canvas in document order.
    expect(canvas.compareDocumentPosition(control) & 4).toBeTruthy()
  })

  it('展开后点击消息之外的地方会自动收起', async () => {
    await paint()
    const bubble = await expand()
    expect(bubble.getAttribute('data-web-page-expanded')).toBe('true')

    await act(async () => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    })
    expect(bubble.getAttribute('data-web-page-expanded')).toBe('false')
  })

  it('在页签中打开会把原页签的 tabId 一起交给宿主', async () => {
    const calls: Array<[string, string | undefined]> = []
    await act(async () => {
      root?.render(
        React.createElement(WebPageMessageCard, {
          message: messageOf(),
          onOpenExternal: (url, tabId) => calls.push([url, tabId]),
        }),
      )
    })
    const open = host.querySelector('[data-web-page-open-tab]') as HTMLElement
    expect(open).not.toBeNull()
    await act(async () => {
      open.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    })
    expect(calls).toEqual([['https://example.com/a', 'w:a']])
  })

  it('展开且没有控制权时，点画面先询问是否取得控制权', async () => {
    await paint()
    await expand()
    const ask = host.querySelector('[data-web-page-ask-control]') as HTMLElement
    expect(ask).not.toBeNull()

    await act(async () => {
      ask.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    })
    const dialog = host.querySelector('[role="alertdialog"]') as HTMLElement
    expect(dialog).not.toBeNull()

    // Last button is the primary "Take control" action.
    const buttons = dialog.querySelectorAll('button')
    await act(async () => {
      buttons[buttons.length - 1]?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    })
    expect(controlOf('w:a')).toBe('user')
    expect(host.querySelector('[data-web-page-return]')).not.toBeNull()
  })
})
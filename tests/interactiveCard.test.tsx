// @vitest-environment happy-dom
/**
 * Mounts one interactive card: sandbox attribute, compiled CSS in srcDoc, and the bridge submit
 * path (source-checked postMessage -> status flip).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { ChannelMessage } from '../src/agent/types'
import { resetInteractiveRuntime } from '../src/learn/interactive/runtime'
import { InteractiveMessageBubble } from '../src/components/agent/panel/InteractiveMessageBubble'

vi.mock('../src/components/agent/panel/interactiveDoc', async () => {
  const actual = await vi.importActual<typeof import('../src/components/agent/panel/interactiveDoc')>(
    '../src/components/agent/panel/interactiveDoc',
  )
  return { ...actual, interactiveCss: async () => '.p-2{padding:8px}' }
})

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function messageOf(): ChannelMessage {
  return {
    id: 'm1',
    kind: 'agent',
    direction: 'out',
    from: { kind: 'role', id: 'tutor', name: 'Tutor' },
    to: { kind: 'user', id: 'user', name: 'Maxwell' },
    text: '',
    ts: 1,
    interactive: {
      version: 1,
      title: 'Quick check',
      description: 'Pick one',
      html: '<div class="p-2"><button id="ok">OK</button></div>',
      js: 'document.getElementById("ok").onclick = () => message.submit({ choice: "A" })',
      height: 220,
      access: 'read',
      wait: true,
      status: 'ready',
      origin: { conversationId: 'c1', role: 'tutor', goalId: 'g1' },
      createdAt: 1,
    },
  }
}

let host: HTMLDivElement
let root: ReturnType<typeof createRoot> | null = null

beforeEach(() => {
  resetInteractiveRuntime()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root?.unmount())
  host.remove()
  root = null
})

async function paint(): Promise<void> {
  await act(async () => {
    root?.render(React.createElement(InteractiveMessageBubble, { message: messageOf() }))
  })
  await act(async () => {
    await Promise.resolve()
  })
}

describe('InteractiveMessageBubble', () => {
  it('renders a sandboxed iframe with compiled CSS and the card text', async () => {
    await paint()
    const iframe = host.querySelector('iframe') as HTMLIFrameElement
    expect(iframe).toBeTruthy()
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts')
    expect(iframe.getAttribute('srcdoc')).toContain('.p-2{padding:8px}')
    expect(iframe.getAttribute('srcdoc')).toContain('Quick check')
    expect(host.textContent).toContain('Quick check')
    expect(host.textContent).toContain('Pick one')
  })

  it('accepts a source-checked submit and flips the card status', async () => {
    await paint()
    const iframe = host.querySelector('iframe') as HTMLIFrameElement
    const source = iframe.contentWindow
    if (!source) return
    const data = {
      __moji: 'interactive',
      nonce: (iframe.getAttribute('srcdoc') ?? '').match(/var NONCE = "([^"]+)"/)?.[1],
      kind: 'submit',
      id: 'r1',
      result: { choice: 'A' },
    }
    expect(data.nonce).toBeTruthy()
    const event = new MessageEvent('message', { data })
    Object.defineProperty(event, 'source', { value: source })
    await act(async () => {
      window.dispatchEvent(event)
    })
    expect(host.querySelector('[data-interactive-card]')?.getAttribute('data-interactive-status')).toBe('submitted')
  })

  it('pushes a theme update into the live iframe without rebuilding it', async () => {
    await paint()
    const iframe = host.querySelector('iframe') as HTMLIFrameElement
    const postMessage = vi.fn()
    Object.defineProperty(iframe, 'contentWindow', {
      configurable: true,
      value: { postMessage },
    })
    const before = iframe.getAttribute('srcdoc')
    document.documentElement.style.setProperty('--color-paper', '#ffffff')

    await act(async () => {
      document.documentElement.dataset.theme = 'dark'
      await new Promise((resolve) => setTimeout(resolve, 40))
    })
    delete document.documentElement.dataset.theme
    document.documentElement.style.removeProperty('--color-paper')

    const themeCall = postMessage.mock.calls.find((call) => call[0]?.kind === 'theme')
    expect(themeCall?.[0]).toMatchObject({ __moji: 'interactive', kind: 'theme', theme: 'dark' })
    expect(themeCall?.[0]?.css).toContain('--color-paper')
    expect(iframe.getAttribute('srcdoc')).toBe(before)
  })
})
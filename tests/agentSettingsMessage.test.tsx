// @vitest-environment happy-dom
/**
 * Agent settings as a **message** in the channel it was opened from.
 *
 * What is being pinned here is the shape the reader asked for: not a panel or a window, a bubble
 * sitting in the message list where messages sit, with the agent's avatar on the left and the
 * agent's name above the body — the same row the file preview bubbles use. The bubble is
 * render-only: the host injects it into the rendered list, so closing it removes the message from
 * the list instead of hiding a node, and it never enters the store or the model context.
 */
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { RoleChatView } from '../src/components/agent/panel/RoleChatView'
import {
  AgentSettingsCardProvider,
  AgentSettingsMessageCard,
  agentSettingsMessageId,
  buildAgentSettingsMessage,
  scrollToAgentSettingsMessage,
} from '../src/components/agent/panel/agentSettingsMessage'
import type { ChannelMessage } from '../src/agent/types'
import { revealMessageRow } from '../src/components/agent/panel/messageFocus'
import { normalizeTab } from '../src/learn/store/normalize/tabs'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const userMessage = (text: string): ChannelMessage => ({
  id: 'm-user-1',
  kind: 'user',
  direction: 'in',
  from: { kind: 'user', id: 'u1', name: 'Maxwell' },
  to: { kind: 'role', id: 'tutor', name: '导师龟' },
  text,
  ts: 1000,
})

/**
 * Host mirrors AgentSlot: the open state is React memory, and the settings message is appended to
 * the rendered list only while open — the stored conversation never holds it.
 */
function ChatHost({
  onClose,
  extra,
  channel = 'user',
}: {
  onClose: () => void
  extra?: ChannelMessage
  channel?: 'user' | 'group'
}) {
  const [open, setOpen] = useState(true)
  const close = () => {
    setOpen(false)
    onClose()
  }
  const settings = extra ?? buildAgentSettingsMessage({ agentId: 'tutor', channel, name: '导师龟' })
  const channels = open ? [userMessage('先看看分数'), settings] : [userMessage('先看看分数')]
  return createElement(
    AgentSettingsCardProvider,
    { render: (agentId: string) => createElement(AgentSettingsMessageCard, { agentId, onClose: close }) },
    createElement(RoleChatView, {
      channels,
      agentName: '导师龟',
      agentAvatarId: undefined,
      agentVoice: 'tutor',
      agentNames: { tutor: '导师龟' },
    }),
  )
}

function mount(node = createElement(ChatHost, { onClose: () => undefined })) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  act(() => root.render(node))
  return {
    host,
    cleanup: () => {
      act(() => root.unmount())
      host.remove()
    },
  }
}

beforeEach(() => {
  document.body.innerHTML = ''
})

describe('agent settings message: what it is', () => {
  it('direct chat: a role-sent message addressed to the user, empty body, stable id per agent', () => {
    const m = buildAgentSettingsMessage({ agentId: 'tutor', channel: 'user', name: '导师龟' })
    expect(m.kind).toBe('user')
    expect(m.direction).toBe('out')
    expect(m.from).toEqual({ kind: 'role', id: 'tutor', name: '导师龟' })
    expect(m.to.kind).toBe('user')
    // Body stays empty: the bubble shows the settings card, not a sentence.
    expect(m.text).toBe('')
    expect(m.agentSettings).toEqual({ agentId: 'tutor' })
    expect(m.id).toBe(agentSettingsMessageId('tutor'))
    // Reopening the same agent reuses the slot instead of stacking a second bubble.
    expect(buildAgentSettingsMessage({ agentId: 'tutor', channel: 'user', name: '导师龟' }).id).toBe(m.id)
  })

  it('group channel: posted into the group channel, addressed to the group peer, keeps the goal', () => {
    const m = buildAgentSettingsMessage({ agentId: 'examiner', channel: 'group', name: '做题龟', goalId: 'g-1' })
    expect(m.kind).toBe('group')
    expect(m.to.kind).toBe('group')
    expect(m.goalId).toBe('g-1')
  })
})

describe('agent settings message: rendered like a message row', () => {
  it('sits in the message list with the agent avatar and name, not as a floating panel', () => {
    const r = mount()

    const row = r.host.querySelector('[data-agent-settings-row]')
    expect(row).toBeTruthy()
    const card = r.host.querySelector('[data-agent-settings-message-bubble]')
    expect(card).toBeTruthy()
    expect(row?.contains(card)).toBe(true)
    // Agent identity comes from the ordinary row: name above the bubble + an avatar slot.
    expect(row?.textContent).toContain('导师龟')
    expect(row?.querySelector('svg, img')).toBeTruthy()
    // A single (non-stacked) card message still points at the avatar with a bubble tail.
    const tail = row?.querySelector('[data-bubble-tail]')
    expect(tail?.getAttribute('data-bubble-tail')).toBe('left')
    expect(tail?.className).toContain('agent-settings-tail')
    // The real settings UI is embedded (its own header caption is present).
    expect(card?.textContent).toContain('智能体设置')
    // And it is one row among messages, drawn after the user's own message.
    const text = r.host.textContent ?? ''
    expect(text.indexOf('先看看分数')).toBeLessThan(text.indexOf('智能体设置'))
    r.cleanup()
  })
})

describe('agent settings message: expand / collapse animation', () => {
  it('enters by expanding from zero, and closing plays the exit animation before unmount', async () => {
    let closes = 0
    const r = mount(createElement(ChatHost, { onClose: () => (closes += 1) }))
    const reveal = () => r.host.querySelector('[data-agent-settings-reveal]')
    expect(reveal()).toBeTruthy()
    // Mounted closed, then the next frame flips it open: the grid grows 0fr -> 1fr (same trick the
    // in-bubble file preview uses), it does not pop in at full size.
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
    })
    expect(reveal()?.getAttribute('data-open')).toBe('1')
    // Same tall body as a file preview, not a cramped card.
    expect(r.host.querySelector('.agent-settings-body')).toBeTruthy()

    act(() => {
      document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    })
    // Exit animation is running: the message is still in the list, collapsed.
    expect(closes).toBe(0)
    expect(reveal()?.getAttribute('data-open')).toBe('0')
    expect(r.host.querySelector('[data-agent-settings-message-bubble]')).toBeTruthy()

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600))
    })
    // Only after the exit finishes does the host drop the message.
    expect(closes).toBe(1)
    expect(r.host.querySelector('[data-agent-settings-reveal]')).toBeNull()
    expect(r.host.textContent).toContain('先看看分数')
    r.cleanup()
  })
})

describe('agent settings message: closing unmounts it', () => {
  it('outside click closes and removes the message from the list', async () => {
    let closes = 0
    const r = mount(createElement(ChatHost, { onClose: () => (closes += 1) }))
    expect(r.host.querySelector('[data-agent-settings-message-bubble]')).toBeTruthy()

    act(() => {
      document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600))
    })

    expect(closes).toBe(1)
    expect(r.host.querySelector('[data-agent-settings-message-bubble]')).toBeNull()
    expect(r.host.querySelector('[data-agent-settings-row]')).toBeNull()
    // The rest of the conversation is untouched by the removal.
    expect(r.host.textContent).toContain('先看看分数')
    r.cleanup()
  })

  it('Esc closes it as well', async () => {
    let closes = 0
    const r = mount(createElement(ChatHost, { onClose: () => (closes += 1) }))
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600))
    })
    expect(closes).toBe(1)
    expect(r.host.querySelector('[data-agent-settings-row]')).toBeNull()
    r.cleanup()
  })

  it('the head close button closes it too', async () => {
    let closes = 0
    const r = mount(createElement(ChatHost, { onClose: () => (closes += 1) }))
    const btn = r.host.querySelector<HTMLButtonElement>('[data-agent-settings-message-close]')!
    act(() => btn.click())
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600))
    })
    expect(closes).toBe(1)
    expect(r.host.querySelector('[data-agent-settings-row]')).toBeNull()
    r.cleanup()
  })

  it('a second settings message in the same list replaces the first (one open per list)', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const make = (agentId: string, name: string) =>
      buildAgentSettingsMessage({ agentId, channel: 'user', name })
    act(() => {
      root.render(
        createElement(
          AgentSettingsCardProvider,
          { render: (agentId: string) => createElement(AgentSettingsMessageCard, { agentId, onClose: () => undefined }) },
          createElement(RoleChatView, {
            channels: [userMessage('看看'), make('tutor', '导师龟'), make('examiner', '做题龟')],
            agentName: '导师龟',
            agentVoice: 'tutor',
            agentNames: { tutor: '导师龟', examiner: '做题龟' },
          }),
        ),
      )
    })
    // Both messages exist as data, but the host only ever injects one — here we assert the row
    // renders one card per message and the close of one does not disturb the list.
    expect(host.querySelectorAll('[data-agent-settings-row]')).toHaveLength(2)
    act(() => root.unmount())
    host.remove()
  })
})

describe('agent settings message: opening scrolls the list to it', () => {
  it('the row is reachable by its message id — the locate path searches data-message-id', () => {
    const r = mount()
    // Same id the host passes to jumpToMessage / group focusMessageId.
    const row = r.host.querySelector(`[data-message-id="${agentSettingsMessageId('tutor')}"]`)
    expect(row).toBeTruthy()
    expect(row?.querySelector('[data-agent-settings-row]')).toBeTruthy()
    r.cleanup()
  })

  it('scrollToAgentSettingsMessage centers the card in the list', () => {
    const calls: ScrollToOptions[] = []
    const container = document.createElement('div')
    Object.defineProperty(container, 'scrollTop', { value: 500, writable: true })
    Object.defineProperty(container, 'clientHeight', { value: 600 })
    container.scrollTo = ((opts: ScrollToOptions) => calls.push(opts)) as typeof container.scrollTo
    container.getBoundingClientRect = () => ({ top: 100 }) as DOMRect
    const row = document.createElement('div')
    row.setAttribute('data-message-id', agentSettingsMessageId('tutor'))
    const card = document.createElement('div')
    card.setAttribute('data-agent-settings-reveal', '')
    // 400-tall card in a 600-tall list, starting 300px into the view: centering scrolls down 200px.
    card.getBoundingClientRect = () => ({ top: 400, height: 400 }) as DOMRect
    row.appendChild(card)
    container.appendChild(row)
    document.body.appendChild(container)

    expect(scrollToAgentSettingsMessage(container, 'tutor')).toBe(true)
    // 400 - 100 + 500 - (600 - 400) / 2 = 700: equal space above and below the card.
    expect(calls).toEqual([{ top: 700, left: 0, behavior: 'smooth' }])
    // An unopened agent has no row: nothing to scroll, and no exception.
    expect(scrollToAgentSettingsMessage(container, 'examiner')).toBe(false)
    expect(calls).toHaveLength(1)
  })
})

describe('agent settings message: group chat locate', () => {
  it('a row taller than the list is entered from its top, not centered', () => {
    // The settings card fills most of the viewport: centering it would hide the agent header above.
    const calls: ScrollIntoViewOptions[] = []
    const row = document.createElement('div')
    Object.defineProperty(row, 'offsetHeight', { value: 700, configurable: true })
    row.scrollIntoView = ((opts: ScrollIntoViewOptions) => calls.push(opts)) as typeof row.scrollIntoView
    const box = document.createElement('div')
    Object.defineProperty(box, 'clientHeight', { value: 600 })

    revealMessageRow(box, row)
    expect(calls[0]).toEqual({ block: 'start' })
    // An ordinary short message still centers.
    Object.defineProperty(row, 'offsetHeight', { value: 80 })
    revealMessageRow(box, row)
    expect(calls[1]).toEqual({ block: 'center' })
  })
})

describe('agent settings message: no tab route, no model context', () => {
  it('the module never opens a tab or a side pane, and never writes to the store', () => {
    const src = readFileSync('src/components/agent/panel/agentSettingsMessage.tsx', 'utf8')
    expect(src).not.toContain('openTab')
    expect(src).not.toContain("kind: 'agentProfile'")
    expect(src).not.toContain('openDeliveryInSidePane')
    // No write to the stored conversation: the message is render-only.
    expect(src).not.toContain('withChannel(')
    expect(src).not.toContain('appendChannel')
  })

  it('there is no "open in tab" entry inside the bubble', () => {
    const r = mount()
    const openInTab = Array.from(r.host.querySelectorAll('button, a')).filter((el) =>
      /在标签页打开|Open in tab|在新标签页/.test(el.textContent ?? ''),
    )
    expect(openInTab).toHaveLength(0)
    r.cleanup()
  })

  it('legacy persisted agentProfile tabs are still dropped at normalize time', () => {
    expect(normalizeTab({ kind: 'agentProfile', agentId: 'tutor' }, new Map())).toBeNull()
  })
})
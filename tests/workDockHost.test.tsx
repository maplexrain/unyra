// @vitest-environment happy-dom
/**
 * The work dock under a bubble belongs to the conversation, so it hangs under the last **real**
 * reply. Render-only messages — the agent settings card and a page the agent opened — look like
 * replies to the row builder but are not part of the channel; a dock under them reads as work the
 * card itself produced, and in the settings case it left the dock floating under a full-height card.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import { RoleChatView } from '../src/components/agent/panel/RoleChatView'
import { buildAgentSettingsMessage } from '../src/components/agent/panel/agentSettingsMessage'
import type { ChannelMessage } from '../src/agent/types'
import type { WorkSession } from '../src/agent/types'
import type { WorkInlineSource } from '../src/lib/workInline'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const reply = (id: string, text: string): ChannelMessage => ({
  id,
  kind: 'user',
  direction: 'out',
  from: { kind: 'role', id: 'tutor', name: '导师龟' },
  to: { kind: 'user', id: 'u1', name: 'Maxwell' },
  text,
  ts: 1000,
})

const idleWork: WorkSession = {
  id: 'w1',
  name: 'w1',
  status: 'idle',
  runs: 1,
  runtimeMs: 0,
  lastActiveAt: 1,
  roleId: 'tutor',
  roleConversationId: 'c1',
  messages: [],
} as unknown as WorkSession

const work: WorkInlineSource = { sessions: [idleWork], live: [] }

function mount(channels: ChannelMessage[]) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  act(() => {
    root.render(
      createElement(RoleChatView, {
        channels,
        agentName: '导师龟',
        agentVoice: 'tutor',
        work,
        workActions: {},
      }),
    )
  })
  return {
    host,
    cleanup: () => {
      act(() => root.unmount())
      host.remove()
    },
  }
}

describe('work dock host: real replies only', () => {
  it('an agent settings message does not inherit the dock', () => {
    const settings = buildAgentSettingsMessage({ agentId: 'tutor', channel: 'user', name: '导师龟' })
    const r = mount([reply('c1', '先看一眼手上的活'), settings])
    const dock = r.host.querySelector('[data-work-dock]')
    expect(dock).not.toBeNull()
    // The dock lives under the real reply, not under the settings row.
    expect(dock?.closest('[data-agent-settings-row]')).toBeNull()
    expect(dock?.closest('[data-message-id="c1"]')).toBeTruthy()
    r.cleanup()
  })

  it('an embedded web page message does not inherit the dock either', () => {
    const page: ChannelMessage = {
      ...reply('web-1', ''),
      web: { url: 'https://example.com/a', title: 'Example' },
    }
    const r = mount([reply('c1', '打开一下这个页面'), page])
    const dock = r.host.querySelector('[data-work-dock]')
    expect(dock).not.toBeNull()
    // A closed page is an ordinary screenshot and now stacks with the reply; the dock sits under
    // the stack, never under the browser row itself.
    expect(dock?.closest('[data-web-page-row]')).toBeNull()
    expect(dock?.previousElementSibling?.querySelector('[data-message-card]')).toBeTruthy()
    r.cleanup()
  })
})
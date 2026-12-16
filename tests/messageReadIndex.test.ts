// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import {
  chatReadMark,
  markChatRead,
  resetChatReadIndexCache,
  unreadAfter,
  unreadAgentRepliesAfter,
  useChatReadIndex,
} from '../src/components/agent/panel/messageReadIndex'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const m = (id: string, ts: number) => ({ id, ts })

function Probe({
  list,
  pinned,
  active = true,
}: {
  list: { id: string; ts: number }[]
  pinned: boolean
  active?: boolean
}) {
  const unread = useChatReadIndex('group:probe', list, pinned, active)
  return React.createElement('span', { 'data-unread': String(unread) })
}

describe('消息浏览记录（按通道）', () => {
  beforeEach(() => {
    localStorage.clear()
    resetChatReadIndexCache()
  })

  it('没有浏览记录时算 0；记到第一条后只数它后面的', () => {
    const list = [m('a', 10), m('b', 20), m('c', 30)]
    expect(unreadAfter(list, null)).toBe(0)
    expect(markChatRead('group:g1', list[0], 3)).toBe(true)
    expect(unreadAfter(list, chatReadMark('group:g1'))).toBe(2)
    // Recording the same message again does not write a duplicate
    expect(markChatRead('group:g1', list[0], 3)).toBe(false)
  })

  it('名册未读只数 agent 回复；没有浏览记录时整段私聊算未读', () => {
    const list = [
      { id: 'u1', ts: 10, direction: 'in' as const },
      { id: 'a1', ts: 20, direction: 'out' as const },
      { id: 'u2', ts: 30, direction: 'in' as const },
      { id: 'a2', ts: 40, direction: 'out' as const },
    ]
    expect(unreadAgentRepliesAfter(list, null)).toBe(2)
    expect(unreadAgentRepliesAfter(list, { id: 'u1', ts: 10, total: 4 })).toBe(2)
    expect(unreadAgentRepliesAfter(list, { id: 'a1', ts: 20, total: 4 })).toBe(1)
    expect(unreadAgentRepliesAfter(list, { id: 'u2', ts: 30, total: 4 })).toBe(1)
    expect(unreadAgentRepliesAfter(list, { id: 'a2', ts: 40, total: 4 })).toBe(0)
  })

  it('通道彼此隔离：读了一级群聊不影响评论串', () => {
    const list = [m('a', 10), m('b', 20)]
    markChatRead('group:g1', list[1], 2)
    expect(unreadAfter(list, chatReadMark('group:g1'))).toBe(0)
    expect(unreadAfter(list, chatReadMark('group:g1:thread:r1'))).toBe(0)

    markChatRead('group:g1:thread:r1', list[0], 2)
    expect(unreadAfter(list, chatReadMark('group:g1:thread:r1'))).toBe(1)
    // The top-level group chat's mark is not overwritten by the thread's advancement
    expect(chatReadMark('group:g1')!.id).toBe('b')
    expect(chatReadMark('group:g1:thread:r1')!.id).toBe('a')
  })

  it('记录的消息 id 已被历史裁掉时按 ts 兜底，不会把旧消息算成新消息', () => {
    const trimmed = [m('x', 100), m('y', 200)]
    expect(unreadAfter(trimmed, { id: 'gone', ts: 50, total: 999 })).toBe(2)
    expect(unreadAfter(trimmed, { id: 'gone', ts: 150, total: 999 })).toBe(1)
    expect(unreadAfter(trimmed, { id: 'gone', ts: 250, total: 999 })).toBe(0)
  })

  it('hook：贴底时推进浏览位置，脱离后新到的消息才计入角标', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const a = m('a', 10)
    const b = m('b', 20)
    const c = m('c', 30)

    act(() => {
      root.render(React.createElement(Probe, { list: [a], pinned: true }))
    })
    act(() => {
      root.render(React.createElement(Probe, { list: [a, b], pinned: true }))
    })
    expect(chatReadMark('group:probe')!.id).toBe('b')
    expect(host.querySelector('[data-unread]')?.getAttribute('data-unread')).toBe('0')

    act(() => {
      root.render(React.createElement(Probe, { list: [a, b, c], pinned: false }))
    })
    expect(host.querySelector('[data-unread]')?.getAttribute('data-unread')).toBe('1')

    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('hook：隐藏的通道面板不替用户推进已读位置', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const a = m('a', 10)
    const b = m('b', 20)

    act(() => {
      root.render(React.createElement(Probe, { list: [a], pinned: true, active: false }))
    })
    act(() => {
      root.render(React.createElement(Probe, { list: [a, b], pinned: true, active: false }))
    })
    expect(chatReadMark('group:probe')).toBeNull()

    act(() => {
      root.render(React.createElement(Probe, { list: [a, b], pinned: true, active: true }))
    })
    expect(chatReadMark('group:probe')!.id).toBe('b')

    act(() => {
      root.unmount()
    })
    host.remove()
  })
})

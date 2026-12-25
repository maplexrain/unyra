// @vitest-environment happy-dom
/**
 * The group @ picker is portaled to `document.body` (it used to be an absolutely positioned
 * layer inside the composer column, which `.chat-composer-clip { overflow: hidden }` clipped).
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { MentionPicker } from '../src/components/agent/panel/GroupMentionMenu'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null

afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
})

const agents = [
  { id: 'tutor' as const, name: '导师', running: false },
  { id: 'examiner' as const, name: '出题', running: true },
]

describe('群聊 @ 面板（MentionPicker）', () => {
  it('渲染到 document.body、position:fixed，且不在输入列子树内', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const anchor = document.createElement('div')
    host.appendChild(anchor)
    const anchorRef = { current: anchor }

    root = createRoot(host)
    act(() => {
      root!.render(
        createElement(MentionPicker, {
          agents,
          mentionedIds: [],
          pickIndex: 0,
          onPick: () => {},
          anchor: anchorRef,
        }),
      )
    })

    const panel = document.querySelector('[role="listbox"]') as HTMLElement | null
    expect(panel).not.toBeNull()
    // The panel must NOT live inside the composer column that clips overflow
    expect(host.contains(panel!)).toBe(false)
    expect(document.body.contains(panel!)).toBe(true)
    expect(panel!.style.position).toBe('fixed')
    expect(panel!.textContent).toContain('导师')
  })

  it('没有可选智能体时给出空态文案', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() => {
      root!.render(createElement(MentionPicker, { agents: [], mentionedIds: [], pickIndex: 0, onPick: () => {} }))
    })
    expect(document.querySelector('[role="listbox"]')!.textContent).toContain('没有匹配的 agent')
  })
})
// @vitest-environment happy-dom
/**
 * Minimal suggestion-bubble interaction: user-tone entries render below the bubble; clicking one hands the original text to the host
 * (the host fills the input box and auto-sends on the current channel).
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { MessageSuggestions } from '../src/components/agent/panel/MessageSuggestions'

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

afterEach(() => {
  document.body.innerHTML = ''
})

describe('MessageSuggestions', () => {
  it('渲染每条建议，点击回调拿到用户视角的原文', async () => {
    const picked: string[] = []
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(
        createElement(MessageSuggestions, {
          items: ['继续讲下一节', '帮我整理这一章的重点'],
          onPick: (text: string) => picked.push(text),
        }),
      )
    })

    const buttons = [...host.querySelectorAll('button')]
    expect(buttons.map((b) => b.textContent)).toEqual(['继续讲下一节', '帮我整理这一章的重点'])
    await act(async () => {
      buttons[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(picked).toEqual(['帮我整理这一章的重点'])
    await act(async () => root.unmount())
  })

  it('没有建议或没有发送回调时不占位', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(createElement(MessageSuggestions, { items: [], onPick: () => {} }))
    })
    expect(host.querySelector('[data-message-suggest]')).toBeNull()
    await act(async () => root.unmount())
  })
})

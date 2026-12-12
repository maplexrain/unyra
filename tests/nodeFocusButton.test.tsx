// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { NodeFocusButton } from '../src/components/learn/structure/NodeFocusButton'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

describe('NodeFocusButton', () => {
  it('渲染 svg 准星，点击只回调一次，并把 active 写进状态', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    let focusCount = 0

    act(() => {
      root.render(<NodeFocusButton uuid="a" active={false} onFocusNode={() => { focusCount += 1 }} />)
    })
    const button = host.querySelector<HTMLButtonElement>('[data-node-focus]')
    expect(button?.querySelector('svg')).not.toBeNull()
    expect(button?.dataset.nodeFocus).toBe('false')

    act(() => button?.click())
    expect(focusCount).toBe(1)

    act(() => {
      root.render(<NodeFocusButton uuid="a" active onFocusNode={() => { focusCount += 1 }} />)
    })
    expect(host.querySelector<HTMLButtonElement>('[data-node-focus]')?.dataset.nodeFocus).toBe('true')
    expect(host.querySelector<HTMLButtonElement>('[data-node-focus]')?.getAttribute('aria-pressed')).toBe('true')

    act(() => root.unmount())
    host.remove()
  })
})

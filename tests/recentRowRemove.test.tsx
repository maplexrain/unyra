// @vitest-environment happy-dom
/**
 * The "recently opened" row in the new tab: clicking the row opens it; the small x at the row
 * end removes only that entry. The delete and open buttons are two independent buttons; deleting
 * must not also open.
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RecentRow } from '../src/components/learn/explorer/sections'
import type { RecentOpen } from '../src/learn/recents'

let root: Root | null = null
let host: HTMLDivElement | null = null

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const item: RecentOpen = {
  kind: 'local',
  id: 'C:\\notes\\极限.md',
  title: '极限.md',
  hint: 'notes',
  tip: 'C:\\notes\\极限.md',
  at: new Date(2026, 8, 20, 10, 0).getTime(),
}

function render(onOpen = vi.fn(), withRemove = true) {
  const onRemove = withRemove ? vi.fn() : undefined
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() =>
    root!.render(
      createElement(RecentRow, {
        item,
        now: item.at + 60_000,
        onOpen,
        onRemove,
      }),
    ),
  )
  return { onOpen, onRemove }
}

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

describe('最近打开行', () => {
  it('点行体打开目标', () => {
    const { onOpen, onRemove } = render()
    act(() => host!.querySelector('[data-recent-open]')!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onRemove).not.toHaveBeenCalled()
  })

  it('点小叉只移除这一条，不打开目标', () => {
    const { onOpen, onRemove } = render()
    const remove = host!.querySelector('[data-recent-remove]') as HTMLButtonElement
    expect(remove).not.toBeNull()
    act(() => remove.click())
    expect(onRemove).toHaveBeenCalledTimes(1)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('没有移除回调时不画小叉（其他列表复用同一行时保持干净）', () => {
    render(vi.fn(), false)
    expect(host!.querySelector('[data-recent-remove]')).toBeNull()
  })
})

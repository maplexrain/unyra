// @vitest-environment happy-dom
/**
 * annotStatsHost is the module-level wiring for "NodeNote registration, DocFloat read".
 *
 * Regression point: every NodeNote render gets a fresh annotations array / fresh callbacks; it must compare by **content**
 * to decide whether anything changed; otherwise DocFloat is notified on every render, and useSyncExternalStore is woken
 * synchronously until "Maximum update depth exceeded".
 */
import { act } from 'react'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { setAnnotHost, useAnnotHost } from '../src/components/learn/annotStatsHost'
import type { Annotation } from '../src/learn/types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: ReturnType<typeof createRoot> | null = null
let renders = 0
let lastHost: ReturnType<typeof useAnnotHost>

function Probe({ scope }: { scope?: string }) {
  const host = useAnnotHost(scope)
  lastHost = host
  renders++
  return createElement('span', null, host?.annotations.map((a) => a.body).join('|') ?? 'none')
}

afterEach(() => {
  act(() => root?.unmount())
  root = null
  setAnnotHost(undefined)
  renders = 0
})

describe('注解统计 host 的通知粒度', () => {
  it('标注内容没变时，换新数组不触发订阅者重渲染', () => {
    const host = document.createElement('div')
    root = createRoot(host)
    act(() => root!.render(createElement(Probe)))
    const annotations: Annotation[] = [{ id: 'a1', term: '技术', body: '第一版', kind: 'note' }]

    act(() => setAnnotHost({ annotations, onLocate: () => {}, onEdit: () => {}, onDelete: () => {} }))
    expect(host.textContent).toBe('第一版')
    const afterFirst = renders
    const snapshot = lastHost

    // Fresh array, objects, and callbacks, but same content: no further notification; the snapshot object must not change
    act(() =>
      setAnnotHost({
        annotations: annotations.map((a) => ({ ...a })),
        onLocate: () => {},
        onEdit: () => {},
        onDelete: () => {},
      }),
    )
    expect(renders).toBe(afterFirst)
    expect(lastHost).toBe(snapshot)

    // Content genuinely changed: notify once
    act(() =>
      setAnnotHost({
        annotations: [{ ...annotations[0], body: '第二版' }],
        onLocate: () => {},
        onEdit: () => {},
        onDelete: () => {},
      }),
    )
    expect(host.textContent).toBe('第二版')
    expect(renders).toBe(afterFirst + 1)
  })

  it('按页签分槽：一格只看见自己那份文件的标注', () => {
    const host = document.createElement('div')
    root = createRoot(host)
    act(() => root!.render(createElement(Probe, { scope: 'tab-a' })))
    expect(host.textContent).toBe('none')

    // A note registered in another tab (e.g. an open node document in another slot) must not leak into this slot
    act(() =>
      setAnnotHost('tab-b', {
        annotations: [{ id: 'b1', term: '极限', body: '节点文档里的注解', kind: 'note' }],
        onLocate: () => {},
        onEdit: () => {},
        onDelete: () => {},
      }),
    )
    expect(host.textContent).toBe('none')

    act(() =>
      setAnnotHost('tab-a', {
        annotations: [{ id: 'a1', term: '连续', body: '这份文件里的注解', kind: 'note' }],
        onLocate: () => {},
        onEdit: () => {},
        onDelete: () => {},
      }),
    )
    expect(host.textContent).toBe('这份文件里的注解')
  })
})

// @vitest-environment happy-dom
import { act, useEffect, useState } from 'react'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import { useTabPresence } from '../src/lib/tabPresence'
import { sameLearnTab } from '../src/components/learn/tabbar/barGeometry'
import type { LearnTab } from '../src/learn/types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

interface Item { id: string; title: string }

let renders = 0

function Host() {
  renders++
  const [, bump] = useState(0)
  useEffect(() => {
    if (renders === 1) bump(1)
  }, [])
  console.log('presence host render', renders)
  // Simulate TabBar: the parent recomputes a fresh tabs array on every render (both array and elements are new objects)
  const items: Item[] = [
    { id: 'a', title: 'A' },
    { id: 'b', title: 'B' },
  ]
  const rows = useTabPresence(items, (t) => t.id, 20)
  return createElement('span', null, rows.map((r) => r.key).join(','))
}

describe('useTabPresence', () => {
  it('父组件每次给新对象也不会自激', () => {
    const host = document.createElement('div')
    const root = createRoot(host)
    act(() => root.render(createElement(Host)))
    expect(host.textContent).toBe('a,b')
    expect(renders).toBeLessThan(10)
    act(() => root.unmount())
  })

  it('页签 ref 被上游重新造壳不算变，activity 变了才算', () => {
    const a: LearnTab = { id: 'teach:1', ref: { kind: 'teach', nodeId: '1' }, createdAt: 1 }
    const shell: LearnTab = { ...a, ref: { ...a.ref } }
    expect(sameLearnTab(a, shell)).toBe(true)
    expect(sameLearnTab(a, { ...a, activity: true })).toBe(false)
  })
})

// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { StructureCanvas } from '../src/components/learn/structure/StructureCanvas'
import { emptyLearnStore } from '../src/learn/store/empty'
import { docNode } from './v4/storeFixture'
import type { LearnStore } from '../src/learn/types'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

function makeStore(): LearnStore {
  return {
    ...emptyLearnStore(),
    goals: [{ id: 'g1', title: '高数', rootNodeId: 'root', question: '高数', createdAt: 1, updatedAt: 1 }],
    nodes: {
      root: docNode('root', '根文档', 'g1', '正文'),
      'o:root': {
        id: 'o:root',
        goalId: 'g1',
        kind: 'outline',
        title: '大纲',
        createdAt: 1,
        updatedAt: 1,
        data: { intro: '', children: [{ key: 'k1', title: '第一章', summary: '' }] },
      },
    },
    edges: [{ from: 'root', to: 'o:root', createdAt: 1 }],
  }
}

describe('拓扑画布排列方式菜单', () => {
  it('默认分层折叠；菜单里两种方式都在，选纯密铺后重排并写回 layoutMode', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const onChange = vi.fn()

    act(() => {
      root.render(
        React.createElement(StructureCanvas, {
          store: makeStore(),
          goalId: 'g1',
          onChange,
          docs: {} as any,
          exams: {} as any,
        }),
      )
    })

    const trigger = container.querySelector('[data-layout-menu]') as HTMLButtonElement | null
    expect(trigger).toBeTruthy()
    expect(trigger?.textContent).toContain('分层折叠')

    act(() => {
      trigger?.click()
    })
    const menu = container.querySelector('[role="menu"]')
    expect(menu).toBeTruthy()
    expect(container.querySelector('[data-layout-option="folded"]')).toBeTruthy()
    const dense = container.querySelector('[data-layout-option="dense"]') as HTMLButtonElement | null
    expect(dense).toBeTruthy()
    expect(dense?.getAttribute('aria-checked')).toBe('false')

    act(() => {
      dense?.click()
    })

    expect(onChange).toHaveBeenCalledTimes(1)
    const next = onChange.mock.calls[0][0] as { layoutMode?: string; positions: Record<string, unknown> }
    expect(next.layoutMode).toBe('dense')
    expect(Object.keys(next.positions).length).toBeGreaterThan(0)
    expect(container.querySelector('[role="menu"]')).toBeNull()

    act(() => {
      root.unmount()
    })
    container.remove()
  })
})

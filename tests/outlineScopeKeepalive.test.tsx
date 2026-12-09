/**
 * 子域是渲染作用域，父域在浏览子域时必须保持挂载：
 * 同一个根层 DOM 不重建，返回后相机 / 状态仍在。
 */
// @vitest-environment happy-dom
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import OutlineView from '../src/components/learn/OutlineView'
import { addV4Node, docNode, goalRecord, makeV4Store, noteNode, FIXTURE_NOW } from './v4/storeFixture'
import type { NodeRecord } from '../src/learn/v4/types'

vi.mock('../src/components/learn/structure/StructureCanvas', () => ({
  StructureCanvas: ({ scopeOwnerId, onEnterScope }: { scopeOwnerId?: string | null; onEnterScope?: (id: string, title: string) => void }) => (
    <div data-mock-canvas={scopeOwnerId ?? 'root'}>
      <button type="button" data-enter-scope={scopeOwnerId ?? 'root'} onClick={() => onEnterScope?.('f1', '文件1.pdf')}>
        enter
      </button>
    </div>
  ),
}))

function fileNode(id: string, name: string): NodeRecord<'file'> {
  return {
    id,
    goalId: 'g1',
    kind: 'file',
    title: name,
    createdAt: FIXTURE_NOW,
    updatedAt: FIXTURE_NOW,
    data: { fileKind: 'local', url: `@files/${name}` },
  }
}

let root: Root | null = null
let host: HTMLDivElement | null = null

function mount(ui: ReactElement) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(ui))
}

function click(el: Element) {
  act(() => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

describe('OutlineView 子域 keepalive', () => {
  it('进入子域时父层不卸载，返回后同一个根画布 DOM 还在', () => {
    let store = makeV4Store([docNode('d', '文档')], [goalRecord('g1', '目标', 'd')])
    for (let i = 1; i <= 6; i += 1) store = addV4Node(store, fileNode(`f${i}`, `文件${i}.pdf`), 'd')
    store = addV4Node(store, noteNode('n1', '文件1的笔记', '内容'), 'f1')

    mount(
      <OutlineView
        store={store}
        goalId="g1"
        onChangeStructure={vi.fn()}
        docs={{} as never}
        exams={{} as never}
        channel={{} as never}
        active
      />,
    )

    const rootLayer = host!.querySelector('[data-scope-layer="root"]')!
    const rootCanvas = host!.querySelector('[data-mock-canvas="root"]')!
    expect(rootLayer).toBeTruthy()
    expect(rootCanvas).toBeTruthy()

    click(host!.querySelector('[data-enter-scope="root"]')!)

    expect(host!.querySelector('[data-scope-layer="f1"]')).toBeTruthy()
    expect(host!.querySelector('[data-scope-layer="root"]')).toBe(rootLayer)
    expect(host!.querySelector('[data-mock-canvas="root"]')).toBe(rootCanvas)
    expect(rootLayer.getAttribute('aria-hidden')).toBe('true')
    expect(rootLayer.hasAttribute('inert')).toBe(true)

    click(host!.querySelector('button[title="返回上一级"]')!)

    expect(host!.querySelector('[data-scope-layer="f1"]')).toBeNull()
    expect(host!.querySelector('[data-scope-layer="root"]')).toBe(rootLayer)
    expect(host!.querySelector('[data-mock-canvas="root"]')).toBe(rootCanvas)
    expect(rootLayer.getAttribute('aria-hidden')).toBe('false')
    expect(rootLayer.hasAttribute('inert')).toBe(false)
  })

  it('owner 被删除后自动退回根域，根画布仍然不重建', () => {
    let store = makeV4Store([docNode('d', '文档')], [goalRecord('g1', '目标', 'd')])
    for (let i = 1; i <= 6; i += 1) store = addV4Node(store, fileNode(`f${i}`, `文件${i}.pdf`), 'd')
    store = addV4Node(store, noteNode('n1', '文件1的笔记', '内容'), 'f1')

    const view = (s: typeof store) => (
      <OutlineView
        store={s}
        goalId="g1"
        onChangeStructure={vi.fn()}
        docs={{} as never}
        exams={{} as never}
        channel={{} as never}
        active
      />
    )
    mount(view(store))

    const rootLayer = host!.querySelector('[data-scope-layer="root"]')!
    const rootCanvas = host!.querySelector('[data-mock-canvas="root"]')!
    click(host!.querySelector('[data-enter-scope="root"]')!)
    expect(host!.querySelector('[data-scope-layer="f1"]')).toBeTruthy()

    const nodes = { ...store.nodes }
    delete nodes.f1
    const stripped = { ...store, nodes, edges: store.edges.filter((e) => e.from !== 'f1' && e.to !== 'f1') }
    act(() => root!.render(view(stripped)))

    expect(host!.querySelector('[data-scope-layer="f1"]')).toBeNull()
    expect(host!.querySelector('[data-scope-layer="root"]')).toBe(rootLayer)
    expect(host!.querySelector('[data-mock-canvas="root"]')).toBe(rootCanvas)
    expect(rootLayer.getAttribute('aria-hidden')).toBe('false')
  })
})

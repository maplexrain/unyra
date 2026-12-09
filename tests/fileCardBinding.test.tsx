/**
 * 文件卡路径绑定态：已绑定隐藏输入框；手动拖出的卡在未绑定前保留输入框。
 *
 * 是否失效需要原生 stat，测试环境拿不到真实桥，因此这里只验「初始绑定态」与「手动卡显式未绑定」。
 */
// @vitest-environment happy-dom
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { FileCardRow } from '../src/components/learn/structure/CanvasCardRows'
import type { LearnStore } from '../src/learn/types'
import type { CardView } from '../src/components/learn/structure/structureView'

function card(over: { pathBound?: boolean; manualPath?: boolean }): CardView {
  return {
    uuid: 'f1',
    kind: 'file',
    title: 'a.pdf',
    subtitle: '',
    x: 0,
    y: 0,
    file: {
      url: '@files/a.pdf',
      fileKind: 'local',
      ...(over.pathBound !== undefined ? { pathBound: over.pathBound } : {}),
    },
  } as unknown as CardView
}

function store(over: { pathBound?: boolean; manualPath?: boolean }): LearnStore {
  return {
    nodes: {
      f1: {
        id: 'f1',
        kind: 'file',
        title: 'a.pdf',
        data: {
          url: '@files/a.pdf',
          fileKind: 'local',
          ...(over.pathBound !== undefined ? { pathBound: over.pathBound } : {}),
          ...(over.manualPath ? { manualPath: true } : {}),
        },
      },
    },
    edges: [],
  } as unknown as LearnStore
}

let root: Root | null = null
let host: HTMLDivElement | null = null

function mount(ui: ReactElement) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(ui))
}

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

describe('FileCardRow 路径绑定态', () => {
  it('已绑定：不渲染输入框，显示只读路径与锁', () => {
    mount(<FileCardRow card={card({ pathBound: true })} store={store({ pathBound: true })} goalId="g1" />)
    expect(host!.querySelector('input')).toBeNull()
    expect(host!.textContent).toContain('@files/a.pdf')
    expect(host!.querySelector('[aria-label="路径已绑定：只有路径失效时才允许修改"]')).toBeTruthy()
  })

  it('手动拖出的卡未绑定：保留输入框，便于先填路径并自动校验', () => {
    mount(
      <FileCardRow
        card={card({ pathBound: false, manualPath: true })}
        store={store({ pathBound: false, manualPath: true })}
        goalId="g1"
      />,
    )
    expect(host!.querySelector('input')).toBeTruthy()
  })
})

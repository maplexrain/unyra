/**
 * The file card's "Reveal in system explorer" button: in the bound state it calls native.local.reveal directly.
 */
// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const reveal = vi.fn(async () => ({ ok: true as const }))
const stat = vi.fn(async () => ({ ok: true as const, exists: true }))

vi.mock('../src/lib/native', () => ({
  native: () => ({
    local: { reveal },
    files: { stat },
  }),
}))

import { FileCardRow } from '../src/components/learn/structure/CanvasCardRows'
import { emptyLearnStore } from '../src/learn/store/empty'
import type { CardView } from '../src/components/learn/structure/structureView'

let root: Root | null = null
let host: HTMLDivElement | null = null

function makeStore() {
  const store = emptyLearnStore()
  store.goals = [{ id: 'g1', title: '高数', rootNodeId: null, question: '高数', createdAt: 1, updatedAt: 1 }]
  store.nodes.f1 = {
    id: 'f1',
    goalId: 'g1',
    kind: 'file',
    title: '第一章.pdf',
    createdAt: 1,
    updatedAt: 1,
    data: { fileKind: 'local', url: 'C:/Users/test/第一章.pdf', pathBound: true },
  } as never
  return store
}

const card = {
  uuid: 'f1',
  kind: 'file',
  title: '第一章.pdf',
  subtitle: '',
  x: 0,
  y: 0,
  file: { fileKind: 'local', url: 'C:/Users/test/第一章.pdf', pathBound: true },
} as unknown as CardView

beforeEach(() => {
  reveal.mockClear()
  stat.mockClear()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

describe('FileCardRow 资源管理器按钮', () => {
  it('绑定态显示按钮，点击后用绝对路径定位文件', async () => {
    const store = makeStore()
    act(() => {
      root!.render(<FileCardRow card={card} store={store} goalId="g1" />)
    })

    const button = host!.querySelector('button[title="在系统资源管理器中打开"]') as HTMLButtonElement | null
    expect(button).toBeTruthy()
    expect(button!.getAttribute('aria-label')).toBe('在系统资源管理器中打开')

    await act(async () => {
      button!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(reveal).toHaveBeenCalledWith('C:/Users/test/第一章.pdf')
  })
})

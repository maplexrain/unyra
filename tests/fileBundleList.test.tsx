/**
 * 多文件合并列表：渲染层每页 10 条、可翻页、可把文件项从父节点分离。
 *
 * 这里只验组件本身（数据层合并见 tests/fileBundle.test.ts）。
 */
// @vitest-environment happy-dom
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FileBundleList } from '../src/components/learn/structure/FileBundleList'
import type { CardView } from '../src/components/learn/structure/structureView'

function fileCard(i: number): CardView {
  return {
    uuid: `file-${i}`,
    kind: 'file',
    title: `文件${i}.pdf`,
    subtitle: '',
    x: 0,
    y: 0,
    url: `@files/文件${i}.pdf`,
    file: { url: `@files/文件${i}.pdf`, fileKind: 'local', pathBound: true },
  } as unknown as CardView
}

const parent = {
  uuid: 'parent',
  kind: 'note',
  title: '父节点',
  subtitle: '',
  x: 0,
  y: 0,
  fileBundle: { items: Array.from({ length: 12 }, (_, i) => fileCard(i)) },
} as unknown as CardView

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

function hasText(text: string): boolean {
  return !!host?.textContent?.includes(text)
}

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

describe('FileBundleList', () => {
  it('每页只显示 10 条，翻页后显示下一页', () => {
    mount(<FileBundleList card={parent} />)

    expect(hasText('文件0.pdf')).toBe(true)
    expect(hasText('文件9.pdf')).toBe(true)
    expect(hasText('文件10.pdf')).toBe(false)
    expect(hasText('1 / 2')).toBe(true)

    click(host!.querySelector('button[title="下一页"]')!)
    expect(hasText('文件0.pdf')).toBe(false)
    expect(hasText('文件10.pdf')).toBe(true)
    expect(hasText('文件11.pdf')).toBe(true)
    expect(hasText('2 / 2')).toBe(true)
  })

  it('分离按钮把父节点 uuid 与文件 uuid 交给断线通道', () => {
    const onDisconnect = vi.fn()
    mount(<FileBundleList card={parent} onDisconnect={onDisconnect} />)

    click(host!.querySelectorAll('button[title="解除与父节点的连接"]')[0]!)
    expect(onDisconnect).toHaveBeenCalledWith('parent', 'file-0')
  })

  it('文件行带子域徽章，点徽章进入对应渲染子域而不是打开文件', () => {
    const onEnterScope = vi.fn()
    const onOpenFileNode = vi.fn()
    const parentWithScope = {
      ...parent,
      fileBundle: {
        items: [
          { ...fileCard(0), scope: { ownerNodeId: 'file-0', childCount: 3 } },
          ...Array.from({ length: 11 }, (_, i) => fileCard(i + 1)),
        ],
      },
    } as unknown as CardView
    mount(<FileBundleList card={parentWithScope} onEnterScope={onEnterScope} onOpenFileNode={onOpenFileNode} />)

    click(host!.querySelector('button[title="进入这个文件的子域"]')!)
    expect(onEnterScope).toHaveBeenCalledWith('file-0', '文件0.pdf')
    expect(onOpenFileNode).not.toHaveBeenCalled()
  })

  it('合并行带拖放挂下级的落点标记与提示', () => {
    mount(<FileBundleList card={parent} />)

    const row = host!.querySelector('[data-file-bundle-file-id="file-0"]')
    expect(row).toBeTruthy()
    expect(row?.getAttribute('data-file-bundle-file-title')).toBe('文件0.pdf')
    expect(row?.getAttribute('title')).toBe('把节点拖到这一行，可挂成这个文件的下级')
    expect(hasText('拖节点挂下级')).toBe(true)
  })
})

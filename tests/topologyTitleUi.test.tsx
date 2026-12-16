// @vitest-environment happy-dom
/**
 * Topology card title: no longer full width; a pencil button follows the title. Click
 * the pencil to rename in place; click blank space (blur) to submit. The title is
 * single-line truncated by default and expands on hover.
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CardHeader } from '../src/components/learn/structure/cards/CardHeader'
import type { CardView } from '../src/components/learn/structure/structureView'

let root: Root | null = null
let host: HTMLDivElement | null = null

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

const card = {
  uuid: 'node-title',
  kind: 'file',
  title: '一个很长很长很长的文件节点标题',
  file: { fileKind: 'local', url: 'notes/a.md' },
  tags: [],
  createdAt: 1,
} as unknown as CardView

describe('拓扑卡标题 UI', () => {
  it('标题不满宽，铅笔按钮点开输入框，失焦提交改名', () => {
    const onRenameNode = vi.fn(() => ({ ok: true as const }))
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() =>
      root!.render(
        createElement(CardHeader, {
          card,
          tone: 'file',
          isWebNode: false,
          annotations: [],
          showAnnotStats: false,
          onOpenAnnotation: vi.fn(),
          onRenameNode,
        }),
      ),
    )

    const title = host.querySelector('[data-open-title="node-title"]') as HTMLElement
    expect(title).toBeTruthy()
    expect(title.className).not.toContain('flex-1')

    const edit = host.querySelector('[data-title-edit="node-title"]') as HTMLButtonElement
    expect(edit).toBeTruthy()
    act(() => edit.dispatchEvent(new MouseEvent('click', { bubbles: true })))

    const input = host.querySelector('[data-title-input="node-title"]') as HTMLInputElement
    expect(input).toBeTruthy()
    expect(input.value).toBe(card.title)

    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    act(() => {
      setter?.call(input, '改名后的标题')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })))

    expect(onRenameNode).toHaveBeenCalledWith('node-title', '改名后的标题')
    expect(host.querySelector('[data-title-input="node-title"]')).toBeNull()
  })

  it('标题单行省略，悬停时 overflow 放开且不再省略', () => {
    const css = [
      readFileSync('src/styles/topology.css', 'utf8'),
      readFileSync('src/styles/topology-cards.css', 'utf8'),
    ].join('\n').replace(/\/\*[\s\S]*?\*\//g, '')
    const block = css.match(/\.topo-title\s*\{[^}]*\}/)?.[0] ?? ''
    expect(block).toContain('display: block')
    expect(block).toContain('text-overflow: ellipsis')
    expect(block).toContain('white-space: nowrap')
    const hover = css.match(/\.topo-title:hover\s*\{[^}]*\}/)?.[0] ?? ''
    expect(hover).toContain('overflow: visible')
    expect(hover).toContain('text-overflow: clip')
  })
})

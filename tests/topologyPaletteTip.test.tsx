// @vitest-environment happy-dom
/**
 * Bottom node menu of the topology graph: top-level items are doc / file / video / directory / web
 * / summary node; the file group expands its second-level items by default; while dragging the
 * camera it collapses via is-hidden.
 */
import { act, createElement, createRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { CanvasPalette } from '../src/components/learn/structure/CanvasChrome'
import { PALETTE_FILE_ITEMS } from '../src/components/learn/structure/canvasTypes'

let root: Root | null = null
let host: HTMLDivElement | null = null

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

describe('拓扑图左侧节点菜单', () => {
  it('一级项是六个分组入口，文件组默认展开出七个二级项', () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() => root!.render(createElement(CanvasPalette, { paletteRef: createRef<HTMLDivElement>() })))

    expect(host.querySelector('[data-palette-top]')).toBeTruthy()
    expect(host.querySelector('[data-palette-kind]')).toBeTruthy()
    expect(host.querySelectorAll('[data-palette-top]').length).toBe(6)
    expect(Array.from(host.querySelectorAll('[data-palette-top]')).map((item) => item.textContent?.trim())).toEqual([
      '文档', '文件', '视频', '目录', '网页', '归纳节点',
    ])
    const fileGroup = host.querySelector('[data-palette-group="file"]') as HTMLButtonElement | null
    expect(fileGroup).toBeTruthy()
    expect(fileGroup?.getAttribute('aria-expanded')).toBe('true')

    const subItems = host.querySelectorAll('[data-palette-sub="file"] [data-palette-kind]')
    expect(subItems.length).toBe(8)
    // data-palette-label carries the English source label (the visible text goes through t()); the
// tour and the tests address these rows by that stable value.
    expect(Array.from(subItems).map((item) => item.getAttribute('data-palette-label'))).toEqual(
      PALETTE_FILE_ITEMS.map((item) => item.label),
    )
    // Super doc / classroom are file nodes with a viewer, not the old standalone node types
    expect(subItems[2].getAttribute('data-palette-kind')).toBe('file')
    expect(subItems[2].getAttribute('data-palette-preset')).toBe('superdoc')
    expect(subItems[3].getAttribute('data-palette-kind')).toBe('file')
    expect(subItems[3].getAttribute('data-palette-preset')).toBe('classroom')

    // File-type second-level items take different icons by extension / second extension
    const iconKinds = Array.from(subItems).map((item) =>
      item.querySelector('[data-file-kind]')?.getAttribute('data-file-kind'),
    )
    expect(iconKinds).toEqual(['exam', 'exam', 'superdoc', 'classroom', 'markdown', 'text', 'code', 'word'])

    act(() => fileGroup?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(fileGroup?.getAttribute('aria-expanded')).toBe('false')
    expect(host.querySelector('[data-palette-sub="file"]')).toBeNull()
  })

  it('拖拽镜头时通过 is-hidden 收起，CSS 是底部左对齐的横向面板', () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() =>
      root!.render(
        createElement(CanvasPalette, { paletteRef: createRef<HTMLDivElement>(), hidden: true }),
      ),
    )
    expect(host.querySelector('.topo-palette')?.className).toContain('is-hidden')

    const css = readFileSync('src/styles/topology-chrome.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const block = css.match(/\.topo-palette\s*\{[^}]*\}/)?.[0] ?? ''
    expect(block).toContain('flex-wrap: wrap')
    expect(block).toContain('max-width: calc(100% - 10rem)')
    expect(block).toContain('border-radius: 10px')
    // No longer a fixed-width vertical panel on the left
    expect(block).not.toContain('width: 176px')
    expect(block).not.toContain('overflow-y: auto')
    expect(host.querySelector('.topo-palette')?.className).toContain('bottom-4')
    expect(host.querySelector('.topo-palette')?.className).toContain('left-4 ')
    const hidden = css.match(/\.topo-palette\.is-hidden\s*\{[^}]*\}/)?.[0] ?? ''
    expect(hidden).toContain('opacity: 0')
    expect(hidden).toContain('translate: 0 14px')
    expect(hidden).toContain('pointer-events: none')
  })

  it('二级菜单是横向排列，放不下时向上增行', () => {
    const css = readFileSync('src/styles/topology-chrome.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const sub = css.match(/\.topo-palette-sub\s*\{[^}]*\}/)?.[0] ?? ''
    expect(sub).toContain('flex-direction: row')
    // Lines are added above the line that hugs the top-level row (nothing dangles below)
    expect(sub).toContain('flex-wrap: wrap-reverse')
    // No longer a vertical column
    expect(sub).not.toContain('flex-direction: column')
    const subitem = css.match(/\.topo-palette-subitem\s*\{[^}]*\}/)?.[0] ?? ''
    // Each chip keeps its own width in the horizontal band instead of stretching a column row
    expect(subitem).toContain('flex: 0 0 auto')
    expect(subitem).toContain('width: auto')
    // When open, the band's width drives the panel so all carriers stay on one row
    const open = css.match(/\.topo-palette-subwrap\.is-open\s*\{[^}]*\}/)?.[0] ?? ''
    expect(open).toContain('contain: none')
  })
})

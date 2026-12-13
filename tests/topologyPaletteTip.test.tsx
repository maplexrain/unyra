// @vitest-environment happy-dom
/**
 * 拓扑图左侧节点菜单：一级项为 文档 / 文件 / 视频 / 目录 / 网页 / 归纳节点，
 * 文件组默认展开二级项；拖拽镜头时通过 is-hidden 收起。
 */
import { act, createElement, createRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { CanvasPalette } from '../src/components/learn/structure/CanvasChrome'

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
    expect(subItems.length).toBe(7)
    expect(Array.from(subItems).map((item) => item.getAttribute('data-palette-label'))).toEqual([
      '试卷', '超级文档', '课堂', 'Markdown', 'TXT', 'Tex', 'Word',
    ])
    // 超级文档 / 课堂是带 viewer 的文件节点，不是旧的独立节点类型
    expect(subItems[1].getAttribute('data-palette-kind')).toBe('file')
    expect(subItems[1].getAttribute('data-palette-preset')).toBe('superdoc')
    expect(subItems[2].getAttribute('data-palette-kind')).toBe('file')
    expect(subItems[2].getAttribute('data-palette-preset')).toBe('classroom')

    // 文件类二级项按后缀 / 第二后缀拿不同图标
    const iconKinds = Array.from(subItems).map((item) =>
      item.querySelector('[data-file-kind]')?.getAttribute('data-file-kind'),
    )
    expect(iconKinds).toEqual(['exam', 'superdoc', 'classroom', 'markdown', 'text', 'code', 'word'])

    act(() => fileGroup?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(fileGroup?.getAttribute('aria-expanded')).toBe('false')
    expect(host.querySelector('[data-palette-sub="file"]')).toBeNull()
  })

  it('拖拽镜头时通过 is-hidden 收起，CSS 是左侧固定宽纵向面板', () => {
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
    expect(block).toContain('width: 176px')
    expect(block).toContain('max-height: calc(100% - 13.5rem)')
    expect(block).toContain('overflow-y: auto')
    expect(block).toContain('border-radius: 10px')
    const hidden = css.match(/\.topo-palette\.is-hidden\s*\{[^}]*\}/)?.[0] ?? ''
    expect(hidden).toContain('opacity: 0')
    expect(hidden).toContain('translate: -14px 0')
    expect(hidden).toContain('pointer-events: none')
  })
})

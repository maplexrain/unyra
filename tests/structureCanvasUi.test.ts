// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { StructureCanvas } from '../src/components/learn/structure/StructureCanvas'
import { emptyLearnStore } from '../src/learn/store/empty'
import type { LearnStore } from '../src/learn/types'
import { docNode } from './v4/storeFixture'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

function createTestStore(): LearnStore {
  return {
    ...emptyLearnStore(),
    goals: [{ id: 'g1', title: '高数', rootNodeId: 'node-root', question: '高数', createdAt: 1, updatedAt: 1 }],
    nodes: {
      'node-root': docNode(
        'node-root',
        '第 0 站 · 工具箱重启：函数、三角与代数变形 先说个我自己的一段很长很长很长的标题',
        'g1',
        '# 正文',
      ),
      'child-node': docNode(
        'child-node',
        '函数与定义域：先问「哪儿不舒服」一段超长超长超长目标项',
        'g1',
        '# 子文档正文',
      ),
    },
    edges: [{ from: 'node-root', to: 'child-node', createdAt: 1 }],
  }
}
describe('StructureCanvas 节点宇宙 UI 优化测试', () => {
  it('节点列表移到左侧纵向悬浮，「文件」展开出具体二级项', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    const store = createTestStore()

    act(() => {
      root.render(
        React.createElement(StructureCanvas, {
          store,
          goalId: 'g1',
          onChange: vi.fn(),
          docs: {} as any,
          exams: {} as any,
        }),
      )
    })

    const palette = container.querySelector('[data-tour="palette"]') as HTMLDivElement | null
    expect(palette).toBeTruthy()

    // 1. Horizontal along the canvas's lower-left corner (2026-12-15 redesign: moved from a left column to a bottom row)
    expect(palette?.className).toContain('left-4')
    expect(palette?.className).toContain('bottom-4')
    expect(palette?.className).toContain('topo-palette')
    expect(palette?.className).not.toContain('left-1/2')
    expect(palette?.className).not.toContain('-translate-x-1/2')

    // 2. Six top-level items: document first, file expanded by default, then video / outline / web / group node
    const topItems = palette?.querySelectorAll('[data-palette-top]') ?? []
    expect(Array.from(topItems).map((item) => item.textContent?.trim())).toEqual([
      '文档',
      '文件',
      '视频',
      '目录',
      '网页',
      '归纳节点',
    ])
    const fileGroup = palette?.querySelector('[data-palette-group="file"]') as HTMLButtonElement | null
    expect(fileGroup).toBeTruthy()
    expect(fileGroup?.closest('[data-palette-top]')?.textContent).toContain('文件')
    expect(fileGroup?.getAttribute('aria-expanded')).toBe('true')

    // 3. File group expanded by default: exam, open book, superdoc, class, Markdown, TXT, Tex, docx
    const subItems = Array.from(palette?.querySelectorAll('[data-palette-sub="file"] [data-palette-kind]') ?? [])
    // data-palette-label carries the English source label (visible text goes through t()); file
    // formats stay untranslated, so the docx entry is literal
    expect(subItems.map((item) => item.getAttribute('data-palette-label'))).toEqual([
      'Exam',
      'Open-book exam',
      'Super document',
      'Classroom',
      'Markdown',
      'TXT',
      'Tex',
      'docx',
    ])
    expect(subItems.every((item) => item.querySelector('svg'))).toBe(true)

    // 4. The arrow can still collapse the secondary items
    act(() => {
      fileGroup?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(fileGroup?.getAttribute('aria-expanded')).toBe('false')
    expect(palette?.querySelector('[data-palette-sub="file"]')).toBeNull()

    act(() => {
      root.unmount()
    })
    container.remove()
  })

  it('新节点在卡片右上角显示 NEW，按下卡片后回传清除', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const store = createTestStore()
    store.nodes['node-root'] = { ...store.nodes['node-root'], isNew: true }
    const onMarkNodeSeen = vi.fn()

    act(() => {
      root.render(
        React.createElement(StructureCanvas, {
          store,
          goalId: 'g1',
          onChange: vi.fn(),
          docs: {} as any,
          exams: {} as any,
          onMarkNodeSeen,
        }),
      )
    })

    const badge = container.querySelector('.topo-new-badge')
    expect(badge?.textContent).toBe('NEW')

    const card = badge?.closest('.topo-card') as HTMLElement | null
    expect(card).toBeTruthy()
    act(() => {
      card?.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    })
    expect(onMarkNodeSeen).toHaveBeenCalledWith('node-root')

    act(() => {
      root.unmount()
    })
    container.remove()
  })

  it('鼠标经过节点标题时通过 title 属性显示完整标题', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    const store = createTestStore()

    act(() => {
      root.render(
        React.createElement(StructureCanvas, {
          store,
          goalId: 'g1',
          onChange: vi.fn(),
          docs: {} as any,
          exams: {} as any,
        }),
      )
    })

    // 1. Verify the node title element carries the full title in its title attribute
    const fullTitle = '第 0 站 · 工具箱重启：函数、三角与代数变形 先说个我自己的一段很长很长很长的标题'
    const titleSpan = Array.from(container.querySelectorAll('span')).find(
      (el) => el.textContent?.includes('第 0 站'),
    )
    expect(titleSpan).toBeTruthy()
    expect(titleSpan?.getAttribute('title')).toBe(fullTitle)

    act(() => {
      root.unmount()
    })
    container.remove()
  })

  it('节点宇宙放大清晰度：画布平面使用 2D 变换，且不包含 willChange: transform 与 translate3d，消除字体模糊', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const store = createTestStore()

    act(() => {
      root.render(
        React.createElement(StructureCanvas, {
          store,
          goalId: 'g1',
          onChange: vi.fn(),
          docs: {} as any,
          exams: {} as any,
        }),
      )
    })

    // Find the container element holding the card plane
    const plane = container.querySelector('.origin-top-left') as HTMLDivElement | null
    expect(plane).toBeTruthy()

    // Verify the style transform uses a 2D translate and contains no translate3d
    const transformStyle = plane?.style.transform ?? ''
    expect(transformStyle).toContain('translate(')
    expect(transformStyle).not.toContain('translate3d')
    expect(transformStyle).toContain('scale(')

    // Verify there is no willChange: transform in the style (willChange makes Chromium rasterize the layer as a fixed bitmap texture, and bilinear interpolation blurs it when zoomed)
    expect(plane?.style.willChange).toBeFalsy()

    act(() => {
      root.unmount()
    })
    container.remove()
  })
})


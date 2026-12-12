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
      'o:node-root': {
        id: 'o:node-root', goalId: 'g1', kind: 'outline', title: '高数大纲', createdAt: 1, updatedAt: 1,
        data: { intro: '', children: [{ key: 'slot_1', title: '函数与定义域：先问「哪儿不舒服」一段超长超长超长目标项', summary: '' }] },
      },
    },
    edges: [{ from: 'node-root', to: 'o:node-root', createdAt: 1 }],
  }
}
describe('StructureCanvas 节点宇宙 UI 优化测试', () => {
  it('节点列表卡移到顶部居中水平排列，只显示图标，悬停向下弹出 tip 显示类型', () => {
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

    // 1. 验证贴着画布顶部、按内容宽居中；不能铺满整条画布（inset-x-2 会把菜单拉满）
    expect(palette?.className).toContain('top-4')
    expect(palette?.className).toContain('left-1/2')
    expect(palette?.className).toContain('-translate-x-1/2')
    expect(palette?.className).toContain('justify-center')
    expect(palette?.className).not.toContain('inset-x-2')

    // 2. 验证各个项目只显示图标，不显示常驻的类型 label，而是在 hover tip 中向下弹出
    const items = palette?.querySelectorAll('[data-palette-kind]')
    // 现在有 11 项（含最后的「网页」待绑定卡与「归纳」卡）
    expect(items?.length).toBe(11)
    // 归纳必须真的在顶部节点列表里，且悬停 tip 能报出名字：它是最右一格，
    // 画布变窄时最容易被 overflow 裁掉（见 topology-chrome.css 的 .topo-dock）
    const groupItem = palette?.querySelector('[data-palette-kind="group"]')
    expect(groupItem).toBeTruthy()
    expect(groupItem?.querySelector('svg')).toBeTruthy()
    expect(groupItem?.textContent).toContain('归纳')

    items?.forEach((item) => {
      // 包含图标
      const svg = item.querySelector('svg')
      expect(svg).toBeTruthy()

      // 按钮主体本身不含常驻 label 文本
      // tip 存在于 absolute left-1/2 top-full 元素中
      const tip = item.querySelector('span.pointer-events-none') as HTMLSpanElement | null
      expect(tip).toBeTruthy()
      expect(tip?.className).toContain('top-full')
      expect(tip?.className).toContain('group-hover/palette-item:opacity-100')
      expect(tip?.textContent?.trim().length).toBeGreaterThan(0)
    })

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

  it('鼠标经过节点标题和目标项时通过 title 属性显示完整标题', () => {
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

    // 1. 验证节点标题元素带有完整标题的 title 属性
    const fullTitle = '第 0 站 · 工具箱重启：函数、三角与代数变形 先说个我自己的一段很长很长很长的标题'
    const titleSpan = Array.from(container.querySelectorAll('span')).find(
      (el) => el.textContent?.includes('第 0 站'),
    )
    expect(titleSpan).toBeTruthy()
    expect(titleSpan?.getAttribute('title')).toBe(fullTitle)

    // 2. 验证大纲槽位也带有完整的 title 属性
    const slotTitle = '函数与定义域：先问「哪儿不舒服」一段超长超长超长目标项'
    const slotSpan = Array.from(container.querySelectorAll('span')).find(
      (el) => el.textContent?.includes('函数与定义域'),
    )
    expect(slotSpan).toBeTruthy()
    expect(slotSpan?.getAttribute('title')).toBe(slotTitle)

    act(() => {
      root.unmount()
    })
    container.remove()
  })

  it('大纲目标项改名：点击重命名按钮就地替换为 input 输入组件，不允许换行，回车直接提交，无额外浮层', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const store = createTestStore()
    const onRename = vi.fn()

    act(() => {
      root.render(
        React.createElement(StructureCanvas, {
          store,
          goalId: 'g1',
          onChange: vi.fn(),
          docs: {} as any,
          exams: {} as any,
          onRenameOutlineEntry: onRename,
        }),
      )
    })

    // 找到大纲槽位的重命名按钮
    const renameBtn = container.querySelector('[data-rename-slot="slot_1"]') as HTMLButtonElement | null
    expect(renameBtn).toBeTruthy()

    // 点击重命名
    act(() => {
      renameBtn?.click()
    })

    // 验证没有弹出浮层 WheelStop (textarea)
    const modalTextarea = container.querySelector('textarea')
    expect(modalTextarea).toBeNull()

    // 验证原标题 label 位置替换为了 input
    const input = container.querySelector('[data-slot-key="slot_1"] input') as HTMLInputElement | null
    expect(input).toBeTruthy()
    expect(input?.value).toBe('函数与定义域：先问「哪儿不舒服」一段超长超长超长目标项')

    // 模拟输入（带换行符，验证过滤换行）并回车直接提交
    act(() => {
      input!.value = '新标题\n第二行'
      input!.dispatchEvent(new Event('input', { bubbles: true }))
      input!.dispatchEvent(new Event('change', { bubbles: true }))
    })

    // 验证换行符已被过滤
    expect(input?.value).toBe('新标题第二行')

    // 按回车键直接提交
    act(() => {
      input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })

    // 验证触发提交且退出编辑状态
    expect(onRename).toHaveBeenCalledWith('o:node-root', 'slot_1', '新标题第二行')
    expect(container.querySelector('[data-slot-key="slot_1"] input')).toBeNull()

    act(() => {
      root.unmount()
    })
    container.remove()
  })

  it('大纲目标项创建：点击添加目标项就地显示 input 输入组件，不允许换行，回车直接提交，无额外浮层', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const store = createTestStore()
    const onAdd = vi.fn()

    act(() => {
      root.render(
        React.createElement(StructureCanvas, {
          store,
          goalId: 'g1',
          onChange: vi.fn(),
          docs: {} as any,
          exams: {} as any,
          onAddOutlineEntry: onAdd,
        }),
      )
    })

    // 找到添加目标项按钮并验证为原生 button 组件
    const addBtn = container.querySelector('[data-add-slot="o:node-root"]') as HTMLElement | null
    expect(addBtn).toBeTruthy()
    expect(addBtn?.tagName).toBe('BUTTON')
    expect(addBtn?.getAttribute('type')).toBe('button')

    // 点击添加
    act(() => {
      addBtn?.click()
    })

    // 验证没有弹出浮层 WheelStop (textarea)
    const modalTextarea = container.querySelector('textarea')
    expect(modalTextarea).toBeNull()

    // 验证就地显示了 input 组件
    const input = container.querySelector('input[placeholder="新目标项标题..."]') as HTMLInputElement | null
    expect(input).toBeTruthy()

    // 模拟输入带换行文本
    act(() => {
      input!.value = '第一章核心概念\r\n'
      input!.dispatchEvent(new Event('input', { bubbles: true }))
      input!.dispatchEvent(new Event('change', { bubbles: true }))
    })

    expect(input?.value).toBe('第一章核心概念')

    // 按回车键直接提交
    act(() => {
      input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })

    // 验证成功调用 onAddOutlineEntry 并关闭输入组件
    expect(onAdd).toHaveBeenCalledWith('o:node-root', '第一章核心概念')
    expect(container.querySelector('input[placeholder="新目标项标题..."]')).toBeNull()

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

    // 找到包含卡片平面的容器元素
    const plane = container.querySelector('.origin-top-left') as HTMLDivElement | null
    expect(plane).toBeTruthy()

    // 验证 style 中 transform 使用 2D translate，不包含 translate3d
    const transformStyle = plane?.style.transform ?? ''
    expect(transformStyle).toContain('translate(')
    expect(transformStyle).not.toContain('translate3d')
    expect(transformStyle).toContain('scale(')

    // 验证 style 中没有 willChange: transform（willChange 会导致 Chromium 将层栅格化为固定位图纹理，放大时双线性插值产生发糊）
    expect(plane?.style.willChange).toBeFalsy()

    act(() => {
      root.unmount()
    })
    container.remove()
  })
})


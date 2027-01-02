// @vitest-environment happy-dom
/**
 * Global floating resource explorer: size ranges, category folders collapsed by count,
 * resources laid flat, collapse animation, and the global toggle.
 */
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import FloatingResourceExplorer from '../src/components/learn/resource-explorer/FloatingResourceExplorer'
import GlobalResourceExplorer, {
  TOGGLE_EXPLORER_EVENT,
} from '../src/components/learn/resource-explorer/GlobalResourceExplorer'
import {
  EXPLORER_HEIGHT_DEFAULT,
  EXPLORER_HEIGHT_MAX,
  EXPLORER_HEIGHT_MIN,
  EXPLORER_WIDTH_DEFAULT,
  EXPLORER_WIDTH_MAX,
  EXPLORER_WIDTH_MIN,
  clampExplorerHeight,
  clampExplorerWidth,
} from '../src/lib/appearance'
import type { LearnStore } from '../src/learn/types'

function node(id: string, kind: string, title: string, goalId = 'g1') {
  return {
    id,
    kind,
    goalId,
    title,
    description: '',
    status: 'learning',
    origin: 'user',
    data: {},
    createdAt: 1,
    updatedAt: 1,
    deleted: false,
  }
}

function fileNode(id: string, title: string, goalId = 'g1') {
  return {
    ...node(id, 'file', title, goalId),
    data: { fileKind: 'local', url: `@files/${title}`, pathBound: true },
  }
}

function renderPanel(store: LearnStore, props: Record<string, unknown> = {}) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  act(() => {
    root.render(
      createElement(FloatingResourceExplorer, {
        store,
        open: true,
        closing: false,
        onCollapse: () => {},
        onNewGoal: () => {},
        onDeleteGoal: () => {},
        onOpenGoal: () => {},
        onOpenTab: () => {},
        ...props,
      }),
    )
  })
  return { host, root }
}

describe('全局浮动资源管理器', () => {
  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    localStorage.clear()
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1600 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 1000 })
  })

  it('宽度默认 330、300~400；高度默认 750px、420~1100px', () => {
    expect(EXPLORER_WIDTH_DEFAULT).toBe(330)
    expect(EXPLORER_WIDTH_MIN).toBe(300)
    expect(EXPLORER_WIDTH_MAX).toBe(400)
    expect(EXPLORER_HEIGHT_DEFAULT).toBe(750)
    expect(EXPLORER_HEIGHT_MIN).toBe(420)
    expect(EXPLORER_HEIGHT_MAX).toBe(1100)
    expect(clampExplorerWidth(600)).toBe(400)
    expect(clampExplorerWidth(200)).toBe(300)
    expect(clampExplorerHeight(2000)).toBe(1100)
    expect(clampExplorerHeight(100)).toBe(420)
  })

  it('窗口缩到 960×640 时，浮动面板自动限制高度并完整留在视口内', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 960 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 640 })
    const store = {
      goals: [{ id: 'g1', title: '英语语法', question: '语法', rootNodeId: null, createdAt: 1, updatedAt: 1 }],
      nodes: {},
      edges: {},
      resources: {},
      activeGoalId: 'g1',
    } as unknown as LearnStore
    const { host, root } = renderPanel(store)
    const expanded = host.querySelector<HTMLElement>('[data-resource-explorer="expanded"]')
    expect(expanded?.style.width).toBe('330px')
    expect(expanded?.style.height).toBe('584px')
    expect(expanded?.style.top).toBe('48px')
    expect(expanded?.style.left).toBe('24px')
    act(() => root.unmount())
    host.remove()
  })

  it('「学习目标」区有新建按钮，点击回调宿主创建目标', () => {
    const store = {
      goals: [{ id: 'g1', title: '英语语法', question: '语法', rootNodeId: null, createdAt: 1, updatedAt: 1 }],
      nodes: {},
      edges: {},
      resources: {},
      activeGoalId: 'g1',
    } as unknown as LearnStore
    const onNewGoal = vi.fn()
    const { host, root } = renderPanel(store, { onNewGoal })
    act(() => {
      host.querySelector<HTMLButtonElement>('button[title="新建学习目标"]')?.click()
    })
    expect(onNewGoal).toHaveBeenCalledTimes(1)
    act(() => root.unmount())
    host.remove()
  })

  it('学习目标行右键菜单：重命名走行内输入，删除先让行内按钮变为二次确认', () => {
    const store = {
      goals: [{ id: 'g1', title: '英语语法', question: '语法', rootNodeId: null, createdAt: 1, updatedAt: 1 }],
      nodes: {},
      edges: {},
      resources: {},
      activeGoalId: 'g1',
    } as unknown as LearnStore
    const onRenameGoal = vi.fn()
    const onDeleteGoal = vi.fn()
    const { host, root } = renderPanel(store, { onRenameGoal, onDeleteGoal })

    const goalRow = () =>
      [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.title.startsWith('切换到'))
    act(() => {
      goalRow()?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 30 }))
    })
    const menu = document.querySelector<HTMLElement>('[role="menu"]')
    expect(menu).not.toBeNull()

    act(() => {
      [...menu!.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('重命名'))?.click()
    })
    const input = host.querySelector<HTMLInputElement>('input[autofocus], input')
    expect(input).not.toBeNull()
    act(() => {
      if (input) {
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
        setValue.call(input, '英语语法（重命名）')
        input.dispatchEvent(new Event('input', { bubbles: true }))
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      }
    })
    expect(onRenameGoal).toHaveBeenCalledWith('g1', '英语语法（重命名）')

    // Re-right-click after the menu closes, this time Delete: row button changes to inline confirm; delete only after second click
    act(() => {
      goalRow()?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 30 }))
    })
    act(() => {
      [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] button')].find((b) => b.textContent?.includes('删除'))?.click()
    })
    expect(onDeleteGoal).not.toHaveBeenCalled()
    const confirm = host.querySelector<HTMLButtonElement>('button[data-goal-delete-confirm="g1"]')
    expect(confirm).not.toBeNull()
    act(() => {
      confirm?.click()
    })
    expect(onDeleteGoal).toHaveBeenCalledWith('g1')

    act(() => root.unmount())
    host.remove()
  })

  it('目标项带删除按钮：第一次点击变为行内二次确认按钮，再次点击才删除', () => {
    const store = {
      goals: [{ id: 'g1', title: '英语语法', question: '语法', rootNodeId: null, createdAt: 1, updatedAt: 1 }],
      nodes: {},
      edges: {},
      resources: {},
      activeGoalId: 'g1',
    } as unknown as LearnStore
    const onDeleteGoal = vi.fn()
    const onOpenGoal = vi.fn()
    const { host, root } = renderPanel(store, { onDeleteGoal, onOpenGoal })

    const del = host.querySelector<HTMLButtonElement>('button[data-goal-delete="g1"]')
    expect(del).not.toBeNull()
    expect(del?.getAttribute('title')).toContain('删除学习目标')
    act(() => {
      del?.click()
    })
    expect(onDeleteGoal).not.toHaveBeenCalled()
    expect(onOpenGoal).not.toHaveBeenCalled()
    const confirm = host.querySelector<HTMLButtonElement>('button[data-goal-delete-confirm="g1"]')
    expect(confirm).not.toBeNull()
    expect(confirm?.textContent).toBe('确认删除')
    act(() => {
      confirm?.click()
    })
    expect(onDeleteGoal).toHaveBeenCalledWith('g1')
    expect(host.querySelector('button[data-goal-delete-confirm="g1"]')).toBeNull()

    act(() => root.unmount())
    host.remove()
  })

  it('左侧目标列表、右侧文件网格；少于两项的分类不显示分类夹，节点按种类平铺', () => {
    const store = {
      goals: [
        { id: 'g1', title: '英语语法', question: '语法', rootNodeId: 'root', createdAt: 1, updatedAt: 1 },
        { id: 'g2', title: '线性代数', question: '线代', rootNodeId: null, createdAt: 2, updatedAt: 2 },
      ],
      nodes: {
        root: node('root', 'doc', '英语语法总纲'),
        child: node('child', 'doc', '从句'),
        note: fileNode('note', '时态笔记.md'),
      },
      edges: { e1: { id: 'root->child', from: 'root', to: 'child', kind: 'parent' } },
      resources: { g1: [{ uuid: 'r1', name: '音标图', ext: 'png', bytes: 1, createdAt: 1 }] },
      activeGoalId: 'g1',
    } as unknown as LearnStore

    const { host, root } = renderPanel(store)
    const expanded = host.querySelector<HTMLElement>('[data-resource-explorer="expanded"]')
    expect(expanded).not.toBeNull()
    expect(expanded?.style.width).toBe('330px')
    expect(expanded?.style.height).toBe('750px')
    expect(expanded?.style.animation).toContain('moji-explorer-in')

    const text = host.textContent ?? ''
    expect(text).toContain('英语语法')
    expect(text).toContain('线性代数')
    expect(text).toContain('教学文档')
    expect(text).toContain('英语语法总纲')
    expect(text).toContain('从句')
    expect(text).toContain('时态笔记')
    // "Note" and "Static resources" folders with a single item have no folder heading
    const folderLabels = [...host.querySelectorAll('button[aria-expanded]')].map((b) => b.textContent ?? '')
    expect(folderLabels.some((x) => x.includes('笔记'))).toBe(false)
    expect(folderLabels.some((x) => x.includes('静态资源'))).toBe(false)
    expect(folderLabels.some((x) => x.includes('试卷'))).toBe(false)

    // Windows Explorer-like layout: goal list on the left, the selected goal's files on the right
    const goalsPane = host.querySelector<HTMLElement>('[data-explorer-goals]')!
    const filesPane = host.querySelector<HTMLElement>('[data-explorer-files]')!
    expect(goalsPane.parentElement).toBe(filesPane.parentElement)
    expect(goalsPane.parentElement?.className).toContain('flex')
    expect(goalsPane.className).toContain('border-r')
    expect(goalsPane.className).toContain('shrink-0')
    expect(filesPane.className).toContain('flex-1')
    expect(filesPane.className).toContain('min-w-0')
    const docGrid = filesPane.querySelector<HTMLElement>('[data-explorer-grid="doc"]')!
    expect(docGrid.className).toContain('grid')
    expect(docGrid.style.gridTemplateColumns).toBe('repeat(auto-fill, minmax(104px, 1fr))')

    // Root and child docs are both top-level tiles in the same grid: no indentation from the parent edge
    const tiles = [...host.querySelectorAll<HTMLButtonElement>('button[data-explorer-item]')]
    for (const title of ['英语语法总纲', '从句']) {
      const tile = tiles.find((b) => b.textContent?.includes(title))
      expect(tile).not.toBeUndefined()
      expect(tile?.style.paddingLeft).toBe('')
      expect(tile?.closest('[data-explorer-grid="doc"]')).not.toBeNull()
    }

    // Folder expand / collapse: content nodes are not unmounted; height animation uses the grid-template-rows transition
    const docFolder = [...host.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')].find((b) =>
      b.textContent?.includes('教学文档'),
    )!
    expect(docFolder.getAttribute('aria-expanded')).toBe('true')
    act(() => docFolder.click())
    expect(docFolder.getAttribute('aria-expanded')).toBe('false')
    const fold = docFolder.parentElement?.querySelector<HTMLElement>('.moji-fold')
    expect(fold?.className).not.toContain('moji-fold-open')

    act(() => root.unmount())
    host.remove()
  })

  it('网页节点单列一类：列表里有「网页」分类夹，点这一行打开它绑定的那一页', () => {
    const store = {
      goals: [{ id: 'g1', title: '英语语法', question: '语法', rootNodeId: null, createdAt: 1, updatedAt: 1 }],
      nodes: {
        w1: { ...node('w1', 'web', 'Coinbase 帮助中心'), data: { url: 'https://help.coinbase.com/x' } },
        w2: { ...node('w2', 'web', 'MDN 事件循环'), data: { url: 'https://developer.mozilla.org/y' } },
      },
      edges: {},
      resources: {},
      activeGoalId: 'g1',
    } as unknown as LearnStore
    const onOpenTab = vi.fn()
    const { host, root } = renderPanel(store, { onOpenTab })

    const folderLabels = [...host.querySelectorAll('button[aria-expanded]')].map((b) => b.textContent ?? '')
    expect(folderLabels.some((x) => x.includes('网页'))).toBe(true)
    expect(host.textContent).toContain('Coinbase 帮助中心')

    const row = [...host.querySelectorAll<HTMLButtonElement>('button[title]')].find((b) =>
      b.textContent?.includes('Coinbase 帮助中心'),
    )
    act(() => {
      row?.click()
    })
    // What opens is still the web tab, carrying the node identity (the tab writes back title / favicon / screenshot from it)
    expect(onOpenTab).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'web', url: 'https://help.coinbase.com/x', fileNodeId: 'w1' }),
    )

    act(() => root.unmount())
    host.remove()
  })

  it('弹出与收起都朝最近一侧滑动淡入淡出，不留窄轨；点击收起按钮触发回调', () => {
    const store = {
      goals: [{ id: 'g1', title: '英语语法', question: '语法', rootNodeId: null, createdAt: 1, updatedAt: 1 }],
      nodes: {},
      edges: {},
      resources: {},
      activeGoalId: 'g1',
    } as unknown as LearnStore
    const onCollapse = vi.fn()
    const { host, root } = renderPanel(store, { closing: true, onCollapse })

    const panel = host.querySelector<HTMLElement>('[data-resource-explorer="closing"]')
    expect(panel).not.toBeNull()
    expect(panel?.style.animation).toContain('moji-explorer-out')
    expect(panel?.style.getPropertyValue('--explorer-exit-x')).not.toBe('')
    expect(host.textContent).not.toContain('展开资源管理器')

    act(() => {
      ;(panel as HTMLElement).querySelector<HTMLButtonElement>('button[title="收起资源管理器"]')?.click()
    })
    expect(onCollapse).toHaveBeenCalledTimes(1)

    act(() => root.unmount())
    host.remove()
  })

  it('全局宿主：顶栏事件与 Alt+R 都能开关，收起动画结束后不占 DOM', () => {
    const store = {
      goals: [{ id: 'g1', title: '英语语法', question: '语法', rootNodeId: null, createdAt: 1, updatedAt: 1 }],
      nodes: {},
      edges: {},
      resources: {},
      activeGoalId: 'g1',
    } as unknown as LearnStore
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    act(() => {
      root.render(createElement(GlobalResourceExplorer, { store, onOpenTab: () => {}, onNewGoal: () => {}, onDeleteGoal: () => {} }))
    })
    expect(host.querySelector('[data-resource-explorer]')).toBeNull()

    act(() => {
      window.dispatchEvent(new Event(TOGGLE_EXPLORER_EVENT))
    })
    expect(host.querySelector('[data-resource-explorer="expanded"]')).not.toBeNull()

    vi.useFakeTimers()
    act(() => {
      window.dispatchEvent(new Event(TOGGLE_EXPLORER_EVENT))
    })
    expect(host.querySelector('[data-resource-explorer="closing"]')).not.toBeNull()
    act(() => {
      vi.advanceTimersByTime(260)
    })
    expect(host.querySelector('[data-resource-explorer]')).toBeNull()
    vi.useRealTimers()

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', code: 'KeyR', altKey: true }))
    })
    expect(host.querySelector('[data-resource-explorer="expanded"]')).not.toBeNull()

    act(() => root.unmount())
    host.remove()
  })
})

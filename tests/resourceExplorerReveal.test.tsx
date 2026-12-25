// @vitest-environment happy-dom
/**
 * Resource explorer "Show in File Manager" context menu.
 *
 * Goal rows and locatable node rows (bound file nodes, resolved directories, persisted records)
 * reveal their absolute disk path through the existing local:reveal IPC; rows without a disk
 * path keep the item visible but disabled. The goal menu's rename / delete entries stay intact.
 */
import { createElement, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import FloatingResourceExplorer from '../src/components/learn/resource-explorer/FloatingResourceExplorer'
import { refreshStorageRoot, setUserScope } from '../src/lib/storage'
import type { LearnStore } from '../src/learn/types'

const reveal = vi.fn(async () => ({ ok: true as const }))

function node(id: string, kind: string, title: string, goalId = 'g1', data: Record<string, unknown> = {}) {
  return {
    id,
    kind,
    goalId,
    title,
    description: '',
    status: 'learning',
    origin: 'user',
    data,
    createdAt: 1,
    updatedAt: 1,
    deleted: false,
  }
}

function makeStore(nodes: Record<string, unknown> = {}): LearnStore {
  return {
    goals: [{ id: 'g1', title: '英语语法', question: '语法', rootNodeId: null, createdAt: 1, updatedAt: 1 }],
    nodes,
    edges: {},
    resources: {},
    activeGoalId: 'g1',
  } as unknown as LearnStore
}

let root: Root | null = null
let host: HTMLDivElement | null = null

function renderPanel(store: LearnStore, props: Record<string, unknown> = {}) {
  host = document.createElement('div')
  document.body.appendChild(host)
  const localRoot = createRoot(host)
  root = localRoot
  act(() => {
    localRoot.render(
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
}

function openMenu(menuButton: HTMLButtonElement | undefined) {
  act(() => {
    menuButton?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 30 }))
  })
  return document.querySelector<HTMLElement>('[role="menu"]')
}

function revealItem(menu: HTMLElement | null): HTMLButtonElement | undefined {
  return [...menu!.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]')].find((b) =>
    b.textContent?.includes('在文件管理器中打开'),
  )
}

describe('资源管理器「在文件管理器中打开」', () => {
  beforeEach(async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    localStorage.clear()
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1600 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 1000 })
    reveal.mockClear()
    ;(window as { unyraNative?: unknown }).unyraNative = {
      storage: { info: async () => ({ root: 'C:/data' }) },
      local: { reveal },
    }
    setUserScope('u1')
    await refreshStorageRoot()
  })

  afterEach(() => {
    act(() => root?.unmount())
    host?.remove()
    root = null
    host = null
    setUserScope(null)
    delete (window as { unyraNative?: unknown }).unyraNative
  })

  it('目标行右键：菜单里有该项且可点，点击用绝对路径调用 reveal', async () => {
    renderPanel(makeStore())
    const goalRow = () =>
      [...host!.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.title.startsWith('切换到'))
    const menu = openMenu(goalRow())
    expect(menu).not.toBeNull()

    const item = revealItem(menu)
    expect(item).toBeTruthy()
    expect(item!.disabled).toBe(false)

    await act(async () => {
      item!.click()
    })
    expect(reveal).toHaveBeenCalledWith('C:/data/users/u1/goals/g1/manifest.json')
  })

  it('绑定的文件节点：右键菜单可用，reveal 定位到目标 files 目录下的绝对路径', async () => {
    const fileNode = node('f1', 'file', '时态笔记.md', 'g1', {
      fileKind: 'local',
      url: '@files/notes/时态笔记.md',
      pathBound: true,
    })
    renderPanel(makeStore({ f1: fileNode }))

    const row = () =>
      [...host!.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
        b.textContent?.includes('时态笔记'),
      )
    const menu = openMenu(row())
    expect(menu).not.toBeNull()

    const item = revealItem(menu)
    expect(item).toBeTruthy()
    expect(item!.disabled).toBe(false)

    await act(async () => {
      item!.click()
    })
    expect(reveal).toHaveBeenCalledWith('C:/data/users/u1/goals/g1/files/notes/时态笔记.md')
  })

  it('网页节点与未绑定文件：该项置灰，点击不调用 reveal', () => {
    const webNode = node('w1', 'web', 'MDN 事件循环', 'g1', { url: 'https://developer.mozilla.org/y' })
    const looseFile = node('f2', 'file', '未绑定.md', 'g1', {
      fileKind: 'local',
      url: '@files/notes/未绑定.md',
      pathBound: false,
    })
    renderPanel(makeStore({ w1: webNode, f2: looseFile }))

    const rows = [...host!.querySelectorAll<HTMLButtonElement>('button')]
    for (const title of ['MDN 事件循环', '未绑定']) {
      const row = rows.find((b) => b.textContent?.includes(title))
      const menu = openMenu(row)
      const item = revealItem(menu)
      expect(item).toBeTruthy()
      expect(item!.disabled).toBe(true)
      act(() => {
        item!.click()
      })
      expect(reveal).not.toHaveBeenCalled()
      // Close the menu before opening the next one
      act(() => {
        window.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      })
    }
  })

  it('目标菜单原有「重命名 / 删除」两项未被破坏', () => {
    const onDeleteGoal = vi.fn()
    renderPanel(makeStore(), { onDeleteGoal })

    const goalRow = () =>
      [...host!.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.title.startsWith('切换到'))
    const menu = openMenu(goalRow())
    expect(menu).not.toBeNull()

    const labels = [...menu!.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]')].map(
      (b) => b.textContent,
    )
    expect(labels.some((x) => x?.includes('在文件管理器中打开'))).toBe(true)
    expect(labels.some((x) => x?.includes('重命名'))).toBe(true)
    expect(labels.some((x) => x?.includes('删除'))).toBe(true)

    act(() => {
      [...menu!.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]')]
        .find((b) => b.textContent?.includes('删除'))
        ?.click()
    })
    expect(onDeleteGoal).not.toHaveBeenCalled()
    const confirm = host!.querySelector<HTMLButtonElement>('button[data-goal-delete-confirm="g1"]')
    expect(confirm).not.toBeNull()
  })
})

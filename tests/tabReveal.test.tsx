// @vitest-environment happy-dom
/**
 * Display boundary for the tab context menu "Open in Explorer" (user basis 2026-12-09): it appears
 * only for tabs backed by a real standalone file; derived pages such as teaching docs and
 * classrooms do not.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { setLocale } from '../src/i18n'
import { TabMenu } from '../src/components/learn/tabbar/TabBarMenu'
import type { LearnStore, LearnTab } from '../src/learn/types'
import { wsRelOfTab } from '../src/learn/workspace'
import { docNode, makeV4Store } from './v4/storeFixture'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

type Root = ReturnType<typeof createRoot>
let root: Root | null = null
let host: HTMLDivElement | null = null

function render(node: React.ReactElement): HTMLDivElement {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root!.render(node))
  return host
}

afterEach(() => {
  act(() => root?.unmount())
  root = null
  host?.remove()
  host = null
  document.body.innerHTML = ''
})

beforeAll(() => setLocale('zh'))

function store(): LearnStore {
  return makeV4Store(
    [docNode('rootA', '微积分', 'gA')],
    [{ id: 'gA', title: '微积分', question: '微积分', rootNodeId: 'rootA', createdAt: 0, updatedAt: 0 }],
    [],
  )
}

function menuFor(
  tabs: LearnTab[],
  target: LearnTab,
  options: { store?: LearnStore; onReveal?: (tab: LearnTab) => void } = {},
) {
  return createElement(TabMenu, {
    menu: { x: 0, y: 0, id: target.id },
    label: '示例页',
    tabs,
    favorited: false,
    onToggleFavorite: () => {},
    onClose: () => {},
    onPick: () => {},
    ...options,
  })
}

function revealItem(box: HTMLDivElement): HTMLElement | undefined {
  return [...box.ownerDocument.querySelectorAll('[role="menuitem"]')].find((el) =>
    el.textContent?.includes('在资源管理器中打开'),
  ) as HTMLElement | undefined
}

describe('页签右键菜单「在资源管理器中打开」', () => {
  it('外部本地文件页签：出现，点下去交回这枚页签', () => {
    const tab: LearnTab = {
      id: 'l:docx',
      ref: { kind: 'local', path: 'C:/笔记/lesson.docx' },
      createdAt: 0,
    }
    const onReveal = vi.fn()
    const box = render(menuFor([tab], tab, { onReveal }))
    const item = revealItem(box)
    expect(item).toBeTruthy()
    act(() => item!.click())
    expect(onReveal).toHaveBeenCalledWith(tab)
  })

  it('工作区内部文件页签：能推出真实相对路径时出现', () => {
    const s = store()
    const tab: LearnTab = {
      id: 'ws:rootA:项目/a.docx',
      ref: { kind: 'ws', nodeId: 'rootA', seg: '项目/a.docx' },
      createdAt: 0,
    }
    expect(wsRelOfTab(s, tab.ref as { nodeId: string; seg: string })).toBeTruthy()
    const box = render(menuFor([tab], tab, { store: s, onReveal: () => {} }))
    expect(revealItem(box)).toBeTruthy()
  })

  it('节点已删、工作区路径推不出的 ws 页签：不出现', () => {
    const tab: LearnTab = {
      id: 'ws:ghost:a.docx',
      ref: { kind: 'ws', nodeId: 'ghost', seg: 'a.docx' },
      createdAt: 0,
    }
    const box = render(menuFor([tab], tab, { store: store(), onReveal: () => {} }))
    expect(revealItem(box)).toBeUndefined()
  })

  it('教学文档：不出现', () => {
    const tab: LearnTab = { id: 't:d1', ref: { kind: 'teach', nodeId: 'rootA' }, createdAt: 0 }
    const box = render(menuFor([tab], tab, { store: store(), onReveal: () => {} }))
    expect(revealItem(box)).toBeUndefined()
  })

  it('课堂：不出现', () => {
    const tab = {
      id: 'classroom:gA',
      ref: { kind: 'classroom', goalId: 'gA' },
      createdAt: 0,
    } as unknown as LearnTab
    const box = render(menuFor([tab], tab, { store: store(), onReveal: () => {} }))
    expect(revealItem(box)).toBeUndefined()
  })

  it('没有接入 onReveal（例如 WebUI）时：即使本地文件页签也不出现', () => {
    const tab: LearnTab = {
      id: 'l:docx',
      ref: { kind: 'local', path: 'C:/笔记/lesson.docx' },
      createdAt: 0,
    }
    const box = render(menuFor([tab], tab, { store: store() }))
    expect(revealItem(box)).toBeUndefined()
  })
})

// @vitest-environment happy-dom
/**
 * Geometry of the tab right-click menu and its "generate node" item, plus the cached fallback view when a web page fails to open
 * (the 2026-12-05 requirement: fixed 300px-width square-corner menu, an extra "generate node" item on web tabs,
 *  and the body snapshot stored on the node shown on request failure).
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { setLocale } from '../src/i18n'
import { TabMenu } from '../src/components/learn/tabbar/TabBarMenu'
import CachedSnapshotView from '../src/components/learn/web/CachedSnapshotView'
import type { LearnTab } from '../src/learn/types'

// React 18's act needs this flag, otherwise each render dumps a "not configured to support act" line to stderr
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

const webTab: LearnTab = {
  id: 'w:k1',
  ref: { kind: 'web', url: 'https://example.com/a', key: 'k1' },
  createdAt: 0,
}
const docTab: LearnTab = { id: 't:d1', ref: { kind: 'teach', nodeId: 'd1' }, createdAt: 0 }

function menuFor(tabs: LearnTab[], target: LearnTab, onMakeNode?: (tab: LearnTab) => void) {
  return createElement(TabMenu, {
    menu: { x: 0, y: 0, id: target.id },
    label: '示例页',
    tabs,
    favorited: false,
    onToggleFavorite: () => {},
    onClose: () => {},
    onPick: () => {},
    ...(onMakeNode ? { onMakeNode } : {}),
  })
}

describe('页签右键菜单的几何', () => {
  it('定宽 300px、没有圆角（用户 2026-12-05 的口径）', () => {
    const box = render(menuFor([webTab], webTab, () => {}))
    const menu = box.ownerDocument.querySelector('[role="menu"]') as HTMLElement
    expect(menu.className).toContain('w-[300px]')
    expect(menu.className).not.toContain('rounded-lg')
    expect(menu.className).not.toContain('max-w-[240px]')
  })
})

describe('菜单项「生成节点」', () => {
  it('网页项上有这一项，点下去交回这枚页签', () => {
    const onMakeNode = vi.fn()
    const box = render(menuFor([webTab], webTab, onMakeNode))
    const item = [...box.ownerDocument.querySelectorAll('[role="menuitem"]')].find((el) =>
      el.textContent?.includes('生成节点'),
    )
    expect(item).toBeTruthy()
    act(() => (item as HTMLElement).click())
    expect(onMakeNode).toHaveBeenCalledTimes(1)
    expect(onMakeNode.mock.calls[0][0]).toMatchObject({ id: 'w:k1' })
  })

  it('文档项上没有它（这件事只对网页成立）', () => {
    const box = render(menuFor([docTab], docTab, () => {}))
    const texts = [...box.ownerDocument.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent ?? '')
    expect(texts.some((x) => x.includes('生成节点'))).toBe(false)
  })

  it('宿主没给回调时也不画（WebUI 形态下没有真的浏览器）', () => {
    const box = render(menuFor([webTab], webTab))
    const texts = [...box.ownerDocument.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent ?? '')
    expect(texts.some((x) => x.includes('生成节点'))).toBe(false)
  })
})

describe('网页打不开时的缓存兜底', () => {
  it('显示节点上存着的正文、抓取时刻与重试', () => {
    const onRetry = vi.fn()
    const box = render(
      createElement(CachedSnapshotView, {
        content: '这是一段上次成功抓取的正文。',
        cachedAt: Date.UTC(2026, 11, 4, 5, 30),
        url: 'https://example.com/a',
        error: 'ERR_NAME_NOT_RESOLVED',
        onRetry,
      }),
    )
    expect(box.textContent).toContain('这是一段上次成功抓取的正文。')
    expect(box.textContent).toContain('ERR_NAME_NOT_RESOLVED')
    expect(box.textContent).toMatch(/抓取于/)

    const retry = [...box.querySelectorAll('button')].find((b) => b.textContent?.includes('重试'))!
    act(() => retry.click())
    expect(onRetry).toHaveBeenCalledTimes(1)
  })
})

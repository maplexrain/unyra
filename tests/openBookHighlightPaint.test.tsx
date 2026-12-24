// @vitest-environment happy-dom
/**
 * The layer must actually wrap the answer in the teaching-document body, not paint a document-body
 * overlay. This is the regression that the first release missed: the document rendered under
 * `data-doc-pane`, not `data-file-pane`, and the fixed rectangle overlay leaked onto other pages.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OpenBookHighlightLayer } from '../src/components/learn/OpenBookHighlightLayer'

let host: HTMLDivElement
let container: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  host.setAttribute('data-doc-pane', 'active')
  const body = document.createElement('div')
  body.setAttribute('data-openbook-scan', '')
  body.innerHTML = '<p>资料强调：处理函数的第一步永远是先求定义域，再谈变形或求值。</p>'
  host.appendChild(body)
  document.body.appendChild(host)

  const otherPage = document.createElement('div')
  otherPage.setAttribute('data-app-page', 'glossary')
  otherPage.innerHTML = '<p>释义页也出现“先求定义域”，这里不是资料渲染层。</p>'
  document.body.appendChild(otherPage)

  // A resident but inactive teaching pane: content-visibility:hidden keeps a layout box, so a
  // rect-only visibility check would wrongly wrap text in a document the user is not reading.
  const idle = document.createElement('div')
  idle.setAttribute('data-doc-pane', 'idle')
  const idleBody = document.createElement('div')
  idleBody.setAttribute('data-openbook-scan', '')
  idleBody.innerHTML = '<p>后台文档也出现先求定义域。</p>'
  idle.appendChild(idleBody)
  document.body.appendChild(idle)

  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)

  // happy-dom has no layout; give every element a non-empty box so `visible()` exercises the real
  // text-index path rather than its empty-layout fallback.
  const rect = { left: 24, top: 32, width: 92, height: 18, right: 116, bottom: 50, x: 24, y: 32, toJSON: () => ({}) }
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([rect] as unknown as DOMRectList)
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  host.remove()
  document.querySelectorAll('[data-app-page]').forEach((node) => node.remove())
  document.querySelectorAll('[data-doc-pane="idle"]').forEach((node) => node.remove())
  document.querySelectorAll('[data-openbook-highlight-layer]').forEach((node) => node.remove())
  vi.restoreAllMocks()
})

describe('开卷考试主窗口高亮', () => {
  it('在教学文档正文中包裹答案，使用字体高亮而不是全局遮罩', async () => {
    await act(async () => {
      root.render(
        <OpenBookHighlightLayer
          enabled
          answers={[{ questionId: 'q1', text: '先求定义域' }]}
        />,
      )
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
    })
    const marks = document.querySelectorAll('.openbook-highlight-text')
    expect(marks.length).toBeGreaterThan(0)
    expect(marks[0]?.textContent).toBe('先求定义域')
    expect(marks[0]?.getAttribute('data-openbook-hit')).not.toBeNull()
    expect(marks[0]?.getAttribute('style') ?? '').not.toContain('background')
    const otherPage = document.querySelector('[data-app-page]')
    expect(otherPage?.querySelector('.openbook-highlight-text') ?? null).toBeNull()
    const idle = document.querySelector('[data-doc-pane="idle"]')
    expect(idle?.querySelector('.openbook-highlight-text') ?? null).toBeNull()
    expect(document.querySelector('[data-openbook-highlight-layer]')).toBeNull()
  })

  it('文档从后台切回前台后重新扫描，不要求重新开始考试', async () => {
    await act(async () => {
      root.render(
        <OpenBookHighlightLayer
          enabled
          answers={[{ questionId: 'q1', text: '先求定义域' }]}
        />,
      )
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
    })
    const idle = document.querySelector<HTMLElement>('[data-doc-pane="idle"]')
    expect(idle?.querySelector('.openbook-highlight-text') ?? null).toBeNull()

    await act(async () => {
      idle?.setAttribute('data-doc-pane', 'active')
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    expect(idle?.querySelector('.openbook-highlight-text')?.textContent).toBe('先求定义域')
  })
})
// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import MarkdownView from '../src/components/MarkdownView'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

function paragraphs(count: number): string {
  return Array.from(
    { length: count },
    (_, i) => `<p>第 ${i} 段，用来验证教学文档不会一次性把整篇塞进 DOM。</p>`,
  ).join('')
}

describe('MarkdownView 教学文档分片', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('先挂首片，再在空闲时补齐整篇', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() =>
      root.render(
        createElement(MarkdownView, { html: paragraphs(400), progressive: true, active: true }),
      ),
    )
    await flush()

    const body = host.firstElementChild as HTMLElement
    expect(body).toBeTruthy()
    const firstCount = body.getElementsByTagName('*').length
    expect(firstCount).toBeGreaterThan(10)
    expect(firstCount).toBeLessThan(1500)

    await vi.waitFor(
      () => expect(body.textContent).toContain('第 399 段'),
      { timeout: 5000, interval: 25 },
    )
    expect(body.getElementsByTagName('*').length).toBeGreaterThanOrEqual(400)

    act(() => root.unmount())
    host.remove()
  })

  it('非分片路径仍然一次渲染完整正文', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => root.render(createElement(MarkdownView, { html: paragraphs(1600) })))
    await flush()

    const body = host.firstElementChild as HTMLElement
    expect(body.getElementsByTagName('*').length).toBeGreaterThan(1500)
    expect(body.textContent).toContain('第 1599 段')

    act(() => root.unmount())
    host.remove()
  })

  it('隐藏页签只挂首片，切回来后才继续补', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const html = paragraphs(400)
    act(() =>
      root.render(createElement(MarkdownView, { html, progressive: true, active: false })),
    )
    await flush()

    const body = host.firstElementChild as HTMLElement
    expect(body.textContent).toContain('第 0 段')
    expect(body.textContent).not.toContain('第 399 段')

    // Don't hydrate while hidden: doing so would only layout dead content inside display:none
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 120))
    })
    expect(body.textContent).not.toContain('第 399 段')

    act(() =>
      root.render(createElement(MarkdownView, { html, progressive: true, active: true })),
    )
    await vi.waitFor(
      () => expect(body.textContent).toContain('第 399 段'),
      { timeout: 5000, interval: 25 },
    )

    act(() => root.unmount())
    host.remove()
  })
})

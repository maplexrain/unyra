// @vitest-environment happy-dom
/**
 * Left toolbar whole-page translate button: the button must show translating-in-progress, and the tip must make done/total clear.
 * Verifies DOM and interaction only, no webview touch; real translation dispatch lives in useWebTranslate.
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebTranslateButton } from '../src/components/learn/web/WebTranslateButton'
import type { PageTranslateProgress } from '../src/components/learn/web/webTranslateProgress'

let root: Root | null = null
let host: HTMLDivElement | null = null

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function progress(patch: Partial<PageTranslateProgress> = {}): PageTranslateProgress {
  return { tabId: 't1', engine: 'fast', phase: 'translating', done: 4, total: 10, ...patch }
}

function render(p: PageTranslateProgress | null, isObserving = false) {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  const onTranslate = vi.fn()
  const onClear = vi.fn()
  act(() =>
    root!.render(
      createElement(WebTranslateButton, {
        progress: p,
        isObserving,
        onTranslate,
        onClear,
      }),
    ),
  )
  return { host, onTranslate, onClear }
}

function enter(el: HTMLElement): void {
  act(() => {
    el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
  })
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
  vi.useRealTimers()
})

describe('整页翻译工具栏按钮', () => {
  it('未开始时只画图标；悬停 tip 明确说「未开始」，并给两个启动入口', () => {
    const { host } = render(null)
    const button = host.querySelector('[data-web-translate-button]') as HTMLElement
    expect(button.dataset.translatePhase).toBe('idle')
    expect(host.querySelector('[data-web-translate-tip]')).toBeNull()

    enter(button.parentElement as HTMLElement)
    const tip = host.querySelector('[data-web-translate-tip]') as HTMLElement
    expect(tip).not.toBeNull()
    expect(tip.textContent).toContain('未开始')
    expect(tip.textContent).toContain('本页还没有开始整页翻译')
    expect(tip.textContent).toContain('极速双语翻译')
    expect(tip.textContent).toContain('AI 深度双语翻译')
  })

  it('翻译中按钮标记 translating，tip 显示 done/total、百分比与进度条', () => {
    const { host } = render(progress())
    const button = host.querySelector('[data-web-translate-button]') as HTMLElement
    expect(button.dataset.translatePhase).toBe('translating')
    expect(button.getAttribute('title')).toContain('正在翻译 4 / 10 段')

    enter(button.parentElement as HTMLElement)
    const tip = host.querySelector('[data-web-translate-tip]') as HTMLElement
    expect(tip.textContent).toContain('正在翻译中')
    expect(tip.textContent).toContain('正在翻译 4 / 10 段')
    expect(tip.textContent).toContain('40%')
    const bar = tip.querySelector('.bg-seal') as HTMLElement
    expect(bar.style.width).toBe('40%')
  })

  it('完成态显示「已翻译 N 段」，不再转圈', () => {
    const { host } = render(progress({ phase: 'done', done: 10 }))
    const button = host.querySelector('[data-web-translate-button]') as HTMLElement
    expect(button.dataset.translatePhase).toBe('done')
    enter(button.parentElement as HTMLElement)
    const tip = host.querySelector('[data-web-translate-tip]') as HTMLElement
    expect(tip.textContent).toContain('已完成')
    expect(tip.textContent).toContain('已翻译 10 段')
    expect(tip.querySelector('.animate-spin')).toBeNull()
  })

  it('错误态把失败原因放进 tip，并保留重试入口', () => {
    const { host } = render(progress({ phase: 'error', error: '网络超时' }))
    enter(host.querySelector('[data-web-translate-button]')!.parentElement as HTMLElement)
    const tip = host.querySelector('[data-web-translate-tip]') as HTMLElement
    expect(tip.textContent).toContain('失败')
    expect(tip.textContent).toContain('网络超时')
    expect(tip.querySelectorAll('button').length).toBeGreaterThanOrEqual(2)
  })

  it('点「极速」把动作交给宿主；翻译中两个启动按钮禁用', () => {
    const idle = render(null)
    enter(idle.host.querySelector('[data-web-translate-button]')!.parentElement as HTMLElement)
    const fast = Array.from(idle.host.querySelectorAll('[data-web-translate-tip] button')).find((b) =>
      (b.textContent ?? '').includes('极速'),
    ) as HTMLButtonElement
    act(() => fast.click())
    expect(idle.onTranslate).toHaveBeenCalledWith('fast')
  })

  it('翻译中启动按钮禁用，清除按钮仍可用', () => {
    const { host, onClear } = render(progress())
    enter(host.querySelector('[data-web-translate-button]')!.parentElement as HTMLElement)
    const buttons = Array.from(host.querySelectorAll('[data-web-translate-tip] button')) as HTMLButtonElement[]
    const starts = buttons.filter((b) => (b.textContent ?? '').includes('极速') || (b.textContent ?? '').includes('AI'))
    expect(starts.every((b) => b.disabled)).toBe(true)
    const clear = buttons.find((b) => (b.textContent ?? '').includes('清除'))!
    act(() => clear.click())
    expect(onClear).toHaveBeenCalled()
  })
})

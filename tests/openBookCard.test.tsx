// @vitest-environment happy-dom
/**
 * Open-book question card: the blank is an interactive control, not a text input; a mismatch is
 * shown inline and cleared by the session, while the reference answer only appears after the
 * mistake limit. Manual typing is the fallback path, so double-click must open it and Enter/判定
 * must submit exactly what was typed.
 */
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OpenBookQuestionCard } from '../src/components/exam/OpenBookQuestionCard'
import type { ExamQuestion } from '../src/learn/exam'

const question: ExamQuestion = {
  id: 'q1',
  type: 'fill',
  stem: '资料中，极限的 ε-δ 定义要求：对任意给定的____，都存在正数 δ。',
  answer: ['正数 ε'],
  points: 2,
}

const baseProps = {
  index: 1,
  question,
  draft: { value: [], text: '' },
  active: false,
  current: false,
  revealed: false,
  manual: false,
  register: () => {},
  onActivate: () => {},
  onManualMode: () => {},
  onManualCommit: () => {},
}

let root: Root | null = null
let host: HTMLDivElement | null = null

function render(el: ReactElement) {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root!.render(el))
}

afterEach(() => {
  act(() => root?.unmount())
  root = null
  host?.remove()
  host = null
})

describe('开卷题卡', () => {
  it('空位可点击，双击进入手动输入，判定回传输入内容', () => {
    const onActivate = vi.fn()
    const onManualMode = vi.fn()
    const onManualCommit = vi.fn()
    render(
      <OpenBookQuestionCard
        {...baseProps}
        onActivate={onActivate}
        onManualMode={onManualMode}
        onManualCommit={onManualCommit}
      />,
    )
    const blank = host!.querySelector<HTMLButtonElement>('[data-openbook-blank]')
    expect(blank).toBeTruthy()
    act(() => blank!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(onActivate).toHaveBeenCalledTimes(1)
    act(() => blank!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
    expect(onManualMode).toHaveBeenCalledTimes(1)

    act(() =>
      root!.render(
        <OpenBookQuestionCard
          {...baseProps}
          manual
          onManualCommit={onManualCommit}
        />,
      ),
    )
    const input = host!.querySelector<HTMLInputElement>('input')
    expect(input).toBeTruthy()
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(input, '正数 ε')
      input!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => {
      input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(onManualCommit).toHaveBeenCalledWith('正数 ε')
  })

  it('未超过错误上限不显示参考答案；超过后显示', () => {
    render(<OpenBookQuestionCard {...baseProps} />)
    expect(host!.textContent).not.toContain('正数 ε')
    act(() => root!.render(<OpenBookQuestionCard {...baseProps} revealed />))
    expect(host!.textContent).toContain('正数 ε')
  })

  it('错误提示就地显示，空位保留清空后的提示态', () => {
    render(<OpenBookQuestionCard {...baseProps} error="「瞬时速度」和这道题的空不匹配，已清空。" />)
    expect(host!.textContent).toContain('已清空')
    expect(host!.querySelector('[data-openbook-blank]')?.className).toContain('border-red-500')
  })
})
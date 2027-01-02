// @vitest-environment happy-dom
/**
 * Exam question card: tags are rendered, and choice selections are saved as option **content**
 * (legacy letter answers still highlight the matching option; reordered ids stay correct).
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { QuestionBlock } from '../src/components/exam/ExamQuestionCard'
import type { ExamQuestion } from '../src/learn/exam'

function render(q: ExamQuestion, value: string[]) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const onChange = vi.fn()
  act(() => {
    root.render(
      createElement(QuestionBlock, {
        index: 1,
        question: q,
        draft: { value, text: '' },
        current: true,
        onChange,
        register: () => {},
      }),
    )
  })
  return { host, root, onChange }
}

describe('exam question card content answers', () => {
  it('shows question tags and stores the option content when a legacy letter was selected', () => {
    const q: ExamQuestion = {
      id: 'q1',
      type: 'single',
      stem: 'from 的词性？',
      tags: ['语法', '介词'],
      options: [
        { id: 'B', text: '介词' },
        { id: 'A', text: '连词' },
      ],
      answer: ['介词'],
      points: 1,
    }
    const { host, root, onChange } = render(q, ['B'])
    const inputs = host.querySelectorAll<HTMLInputElement>('input[type="radio"]')
    expect(inputs).toHaveLength(2)
    expect(inputs[0].checked).toBe(true)
    expect(inputs[1].checked).toBe(false)
    expect(host.querySelector('[data-question-tags]')?.textContent).toContain('#语法')
    expect(host.querySelector('[data-question-tags]')?.textContent).toContain('#介词')
    act(() => inputs[1].click())
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ value: ['连词'] }), true)
    act(() => root.unmount())
    host.remove()
  })
})

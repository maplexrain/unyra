// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { emptyLearnStore } from '../src/learn/store/empty'
import {
  backfillQuestionBankFromExams,
  formatQuestionBankPayload,
  mergeExamQuestionsIntoBank,
  normalizeQuestionBankItems,
  questionBankOf,
} from '../src/learn/questionBank'
import { goalSidecarTexts, readGoalSidecars } from '../src/learn/v4/sidecars'
import { goalQuestionBankPath } from '../src/learn/v4/paths'
import { rebaseSyncedNode } from '../src/learn/ops/assemble'
import QuestionBankOverlay from '../src/components/learn/questionBank/QuestionBankOverlay'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const questions = [
  {
    stem: 'What is $1+1$?',
    type: 'single' as const,
    options: [
      { id: 'A', text: '1' },
      { id: 'B', text: '2' },
    ],
    answer: ['2'],
    tags: ['arithmetic'],
    rubric: 'Basic addition',
  },
  { stem: 'Explain continuity.', type: 'short' as const, answer: [], tags: ['calculus'], rubric: 'A function has no breaks.' },
  { stem: 'What is $1+1$?', type: 'single' as const, answer: ['B'], rubric: 'Duplicate' },
]

describe('goal question bank', () => {
  it('flattens exam questions into id/tags/title/type/options/answer and dedupes by title+type', () => {
    const store = emptyLearnStore()
    const first = mergeExamQuestionsIntoBank(store, 'g1', questions)
    expect(first.added).toHaveLength(2)
    expect(first.skipped).toBe(1)
    expect(first.total).toBe(2)
    const bank = questionBankOf(first.store, 'g1')
    expect(bank).toHaveLength(2)
    expect(Object.keys(bank[0]).sort()).toEqual(['answer', 'id', 'options', 'tags', 'title', 'type'])
    expect(bank[0].title).toBe('What is $1+1$?')
    expect(bank[0].type).toBe('single')
    expect(bank[0].answer).toBe('2')
    expect(bank[0].options).toEqual(['1', '2'])
    expect(bank[0].tags).toEqual(['arithmetic'])
    expect(bank[1].answer).toBe('A function has no breaks.')
    expect(bank[1].options).toEqual([])
    expect(bank[1].tags).toEqual(['calculus'])

    // Running the same paper again adds nothing and keeps the original ids stable.
    const second = mergeExamQuestionsIntoBank(first.store, 'g1', questions)
    expect(second.added).toHaveLength(0)
    expect(second.updated).toBe(0)
    expect(second.store).toBe(first.store)
    expect(questionBankOf(second.store, 'g1').map((item) => item.id)).toEqual(bank.map((item) => item.id))
  })

  it('upgrades legacy letter-based bank entries with option contents and tags from the exam paper', () => {
    const store = emptyLearnStore()
    store.nodes.f1 = {
      id: 'f1',
      goalId: 'g1',
      kind: 'file',
      title: 'Arithmetic quiz',
      createdAt: 1,
      updatedAt: 1,
      data: {
        viewer: 'exam',
        url: 'goals/g1/files/a.exam.xml',
        exam: {
          examKind: 'quiz',
          level: 'easy',
          minutes: 0,
          questions: [
            {
              id: 'q1',
              type: 'single',
              stem: 'What is 1+1?',
              options: [
                { id: 'A', text: '1' },
                { id: 'B', text: '2' },
              ],
              answer: ['B'],
              points: 1,
            },
          ],
          attempts: [],
        },
      },
    } as never
    store.questionBank = {
      g1: [
        {
          id: 'qb_legacy',
          tags: [],
          title: 'What is 1+1?',
          type: 'single',
          options: [],
          answer: 'B',
        },
      ],
    }
    const next = backfillQuestionBankFromExams(store)
    expect(next).not.toBe(store)
    const item = questionBankOf(next, 'g1')[0]
    expect(item.id).toBe('qb_legacy')
    expect(item.answer).toBe('2')
    expect(item.options).toEqual(['1', '2'])
    expect(item.tags).toEqual(['Arithmetic quiz'])
    // Second pass is a no-op (safe to call from an effect).
    expect(backfillQuestionBankFromExams(next)).toBe(next)
  })

  it('persists the bank as goals/{goalId}/question-bank.json and merges it back on load', async () => {
    const merged = mergeExamQuestionsIntoBank(emptyLearnStore(), 'g1', questions).store
    const text = goalSidecarTexts(merged, 'g1').get(goalQuestionBankPath('g1'))
    expect(text).toBeTruthy()
    const parsed = JSON.parse(text!) as { version: number; questions: unknown[] }
    expect(parsed.version).toBe(1)
    expect(parsed.questions).toHaveLength(2)
    const side = await readGoalSidecars(
      {
        readJson: async <T,>(rel: string) =>
          rel === goalQuestionBankPath('g1') ? (JSON.parse(text!) as T) : null,
      },
      'g1',
    )
    expect(side.questionBank).toHaveLength(2)
    expect(normalizeQuestionBankItems(side.questionBank)).toEqual(questionBankOf(merged, 'g1'))
  })

  it('filters/paginates the read API payload without exposing extra fields', () => {
    const merged = mergeExamQuestionsIntoBank(emptyLearnStore(), 'g1', questions).store
    const bank = questionBankOf(merged, 'g1')
    const all = JSON.parse(formatQuestionBankPayload(bank)) as { count: number; questions: Record<string, unknown>[] }
    expect(all.count).toBe(2)
    expect(Object.keys(all.questions[0]).sort()).toEqual(['answer', 'id', 'options', 'tags', 'title', 'type'])
    const page = JSON.parse(formatQuestionBankPayload(bank, { limit: 1 })) as {
      count: number
      nextOffset: number | null
      questions: unknown[]
    }
    expect(page.count).toBe(2)
    expect(page.questions).toHaveLength(1)
    expect(page.nextOffset).toBe(1)
    const filtered = JSON.parse(formatQuestionBankPayload(bank, { type: 'short' })) as { count: number }
    expect(filtered.count).toBe(1)
  })

  it('keeps bank additions when an async exam sync is rebased onto a newer store', () => {
    const latest = emptyLearnStore()
    latest.nodes.f1 = {
      id: 'f1',
      goalId: 'g1',
      kind: 'file',
      title: 'Paper',
      createdAt: 1,
      updatedAt: 1,
      data: {},
    } as never
    const synced = mergeExamQuestionsIntoBank(latest, 'g1', questions).store
    const rebased = rebaseSyncedNode(latest, synced, 'f1')
    expect(rebased).not.toBeNull()
    expect(questionBankOf(rebased!, 'g1')).toHaveLength(2)
  })

  it('renders a flat question mosaic inside the topology-sized window', async () => {
    const merged = mergeExamQuestionsIntoBank(emptyLearnStore(), 'g1', questions).store
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onClose = vi.fn()
    await act(async () => {
      root.render(
        createElement(QuestionBankOverlay, { goalId: 'g1', store: merged, onClose }),
      )
    })
    const overlay = host.querySelector<HTMLElement>('[data-floating-window="question-bank"]')
    expect(overlay).not.toBeNull()
    expect(overlay?.className).toContain('topo-overlay')
    const win = overlay?.querySelector<HTMLElement>('.topo-window')
    expect(win?.className).toContain('h-[85vh]')
    expect(win?.className).toContain('w-[90vw]')
    expect(host.querySelectorAll('[data-question-bank-item]')).toHaveLength(2)
    expect(host.textContent).toContain('1+1')
    // Options are shown as full contents (not just A/B letters) and tags are visible.
    expect(host.querySelectorAll('[data-question-bank-option]')).toHaveLength(2)
    expect(host.querySelector('[data-question-bank-options]')?.textContent).toContain('1')
    expect(host.querySelector('[data-question-bank-options]')?.textContent).toContain('2')
    expect(host.textContent).toContain('#arithmetic')
    expect(host.textContent).toContain('#calculus')
    await act(async () => root.unmount())
    host.remove()
  })

  it('highlights choice answers by option background, marks true/false with a verdict icon, and only prints reference answers for fill / short', async () => {
    const store = emptyLearnStore()
    store.questionBank = {
      g1: [
        {
          id: 's1',
          tags: [],
          title: '单选',
          type: 'single',
          options: ['甲', '乙', '丙', '丁'],
          answer: '乙',
        },
        {
          id: 'm1',
          tags: [],
          title: '多选',
          type: 'multiple',
          options: ['甲', '乙', '丙'],
          answer: '甲, 丙',
        },
        {
          id: 't1',
          tags: [],
          title: '判断',
          type: 'truefalse',
          options: [],
          answer: 'false',
        },
        {
          id: 'f1',
          tags: [],
          title: '填空',
          type: 'fill',
          options: [],
          answer: '填空参考答案',
        },
        {
          id: 'q1',
          tags: [],
          title: '简答',
          type: 'short',
          options: [],
          answer: '简答参考答案',
        },
      ],
    }
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(createElement(QuestionBankOverlay, { goalId: 'g1', store, onClose: vi.fn() }))
    })
    const card = (id: string) => host.querySelector<HTMLElement>(`[data-question-bank-item="${id}"]`)!
    const single = card('s1')
    expect(single.querySelector('[data-question-bank-options]')?.getAttribute('data-bank-layout')).toBe('row')
    const singleOptions = single.querySelectorAll<HTMLElement>('[data-question-bank-option]')
    expect(singleOptions).toHaveLength(4)
    expect(singleOptions[1].getAttribute('data-question-bank-option-correct')).toBe('true')
    for (const option of singleOptions) {
      expect(option.className).not.toMatch(/\brounded/)
      expect(option.className).not.toMatch(/\bborder\b/)
    }
    expect(singleOptions[0].className).toContain('items-baseline')
    expect(single.querySelector('[data-question-bank-reference]')).toBeNull()

    const multiple = card('m1')
    expect(multiple.querySelector('[data-question-bank-options]')?.getAttribute('data-bank-layout')).toBe('stack')
    expect(multiple.querySelectorAll('[data-question-bank-option-correct="true"]')).toHaveLength(2)
    expect(multiple.querySelector('[data-question-bank-reference]')).toBeNull()

    const judgement = card('t1')
    expect(judgement.querySelector('[data-question-bank-verdict="false"]')).not.toBeNull()
    expect(judgement.querySelector('[data-question-bank-reference]')).toBeNull()

    expect(card('f1').querySelector('[data-question-bank-reference]')?.textContent).toContain('填空参考答案')
    expect(card('q1').querySelector('[data-question-bank-reference]')?.textContent).toContain('简答参考答案')

    await act(async () => root.unmount())
    host.remove()
  })
})

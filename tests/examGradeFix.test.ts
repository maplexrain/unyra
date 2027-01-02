import { describe, expect, it } from 'vitest'
import { gradeObjective, normalizeOptionToken } from '../src/learn/exam/grade'
import { applyGradeResult, upsertExam } from '../src/learn/v4/examView'
import { examByIdInStore } from '../src/learn/v4/examOps'
import type { Exam, ExamAttempt, ExamQuestion } from '../src/learn/exam/types'
import type { LearnStore } from '../src/learn/types'
import { emptyLearnStore } from '../src/learn/store/empty'

const T0 = 1_700_000_000_000

describe('客观题判分容错与归一化 (normalizeOptionToken & gradeObjective)', () => {
  const singleQ: ExamQuestion = {
    id: 'q1',
    type: 'single',
    stem: 'It took me from you. 中 from 是什么词性？',
    points: 1,
    answer: ['A'],
    options: [
      { id: 'A', text: '介词' },
      { id: 'B', text: '连词' },
      { id: 'C', text: '副词' },
      { id: 'D', text: '限定词' },
    ],
  }

  it('normalizeOptionToken 把标准 id、前缀与文本全文统一为选项内容', () => {
    expect(normalizeOptionToken('A', singleQ)).toBe('介词')
    expect(normalizeOptionToken('a', singleQ)).toBe('介词')
    expect(normalizeOptionToken('A. 介词', singleQ)).toBe('介词')
    expect(normalizeOptionToken('A) 介词', singleQ)).toBe('介词')
    expect(normalizeOptionToken('A: 介词', singleQ)).toBe('介词')
    expect(normalizeOptionToken('A 介词', singleQ)).toBe('介词')
    expect(normalizeOptionToken('介词', singleQ)).toBe('介词')
    expect(normalizeOptionToken('连词', singleQ)).toBe('连词')
  })

  it('选择题按选项内容判分：打乱选项顺序或旧字母答案都不会判错', () => {
    const byContent: ExamQuestion = { ...singleQ, answer: ['介词'] }
    expect(gradeObjective(byContent, { questionId: 'q1', value: ['介词'] })).toBe(true)
    expect(gradeObjective(byContent, { questionId: 'q1', value: ['连词'] })).toBe(false)
    // Options reordered (A/B labels now point at different contents): the stored content still grades true.
    const shuffled: ExamQuestion = {
      ...byContent,
      options: [
        { id: 'A', text: '连词' },
        { id: 'B', text: '介词' },
        { id: 'C', text: '副词' },
        { id: 'D', text: '限定词' },
      ],
    }
    expect(gradeObjective(shuffled, { questionId: 'q1', value: ['介词'] })).toBe(true)
    expect(gradeObjective(shuffled, { questionId: 'q1', value: ['连词'] })).toBe(false)
    // Legacy id answers are resolved against the question's current options.
    expect(gradeObjective(shuffled, { questionId: 'q1', value: ['B'] })).toBe(true)
  })

  it('单选题支持容错匹配', () => {
    // Standard answer
    expect(gradeObjective(singleQ, { questionId: 'q1', value: ['A'] })).toBe(true)
    expect(gradeObjective(singleQ, { questionId: 'q1', value: ['B'] })).toBe(false)
    // Answer with option content or prefix
    expect(gradeObjective(singleQ, { questionId: 'q1', value: ['A. 介词'] })).toBe(true)
    expect(gradeObjective(singleQ, { questionId: 'q1', value: ['B. 连词'] })).toBe(false)
    expect(gradeObjective(singleQ, { questionId: 'q1', value: ['介词'] })).toBe(true)
  })

  it('多选题支持容错匹配与乱序匹配', () => {
    const multiQ: ExamQuestion = {
      id: 'qm',
      type: 'multiple',
      stem: '下列哪些是实词？',
      points: 2,
      answer: ['A', 'B'],
      options: [
        { id: 'A', text: '名词' },
        { id: 'B', text: '动词' },
        { id: 'C', text: '冠词' },
      ],
    }
    expect(gradeObjective(multiQ, { questionId: 'qm', value: ['A', 'B'] })).toBe(true)
    expect(gradeObjective(multiQ, { questionId: 'qm', value: ['B', 'A'] })).toBe(true)
    expect(gradeObjective(multiQ, { questionId: 'qm', value: ['A. 名词', 'B. 动词'] })).toBe(true)
    expect(gradeObjective(multiQ, { questionId: 'qm', value: ['A', 'C'] })).toBe(false)
  })

  it('对错题支持常见表达容错', () => {
    const tfQ: ExamQuestion = {
      id: 'qtf',
      type: 'truefalse',
      stem: '词性属于位置',
      points: 1,
      answer: ['true'],
    }
    expect(gradeObjective(tfQ, { questionId: 'qtf', value: ['true'] })).toBe(true)
    expect(gradeObjective(tfQ, { questionId: 'qtf', value: ['yes'] })).toBe(true)
    expect(gradeObjective(tfQ, { questionId: 'qtf', value: ['y'] })).toBe(true)
    expect(gradeObjective(tfQ, { questionId: 'qtf', value: ['false'] })).toBe(false)
    expect(gradeObjective(tfQ, { questionId: 'qtf', value: ['no'] })).toBe(false)
  })
})

describe('非手写机考时 applyGradeResult 防污染与判分一致性', () => {
  const onlineExam: Exam = {
    id: 'e_online',
    nodeId: 'node_test',
    goalId: 'goal_test',
    title: '词性随堂小测',
    kind: 'quiz',
    level: 'easy',
    minutes: 0,
    createdAt: T0,
    attempts: [],
    questions: [
      {
        id: 'q1',
        type: 'single',
        stem: '题1',
        answer: ['A'],
        options: [{ id: 'A', text: '介词' }, { id: 'B', text: '连词' }],
        points: 1,
      },
      {
        id: 'q2',
        type: 'single',
        stem: '题2',
        answer: ['C'],
        options: [{ id: 'A', text: 'old' }, { id: 'C', text: 'opened' }],
        points: 1,
      },
    ],
  }

  function makeStore(): LearnStore {
    return {
      ...emptyLearnStore(),
      goals: [{ id: 'goal_test', title: '英语', question: '英语', rootNodeId: 'node_test', createdAt: T0, updatedAt: T0 }],
      activeGoalId: 'goal_test', activeNodeId: 'node_test',
      nodes: {
        node_test: {
          id: 'node_test', goalId: 'goal_test', kind: 'doc', title: '语法', createdAt: T0, updatedAt: T0,
          data: { teaching: '', description: '', status: 'learning', annotationIds: [], origin: 'user' },
        },
        [onlineExam.id]: {
          id: onlineExam.id, goalId: 'goal_test', kind: 'exam', title: onlineExam.title, createdAt: T0, updatedAt: T0,
          data: { examKind: onlineExam.kind, level: onlineExam.level, minutes: onlineExam.minutes, questions: onlineExam.questions, attempts: [] },
        },
      },
      edges: [{ from: 'node_test', to: onlineExam.id, createdAt: T0 }],
      conversations: [],
    }
  }

  function upsertAttempt(store: LearnStore, examId: string, attempt: ExamAttempt): LearnStore {
    const exam = examByIdInStore(store, examId)
    if (!exam) return store
    return upsertExam(store, { ...exam, attempts: [...exam.attempts.filter((a) => a.id !== attempt.id), attempt] })
  }
  it('普通机考中，Agent 即使返回带文字的 userAnswer，也不得篡改原始 answers，且系统判分保持正确', () => {
    let store = makeStore()
    const attempt: ExamAttempt = {
      id: 'att_online_1',
      startedAt: T0,
      endedAt: T0 + 60_000,
      status: 'submitted',
      answers: [
        { questionId: 'q1', value: ['A'] },
        { questionId: 'q2', value: ['C'] },
      ],
      inputs: [
        { questionId: 'q1', value: ['A'], at: T0 + 10_000 },
        { questionId: 'q2', value: ['C'], at: T0 + 20_000 },
      ],
      dwell: {},
      blurs: [],
      forceSubmit: false,
    }
    store = upsertAttempt(store, onlineExam.id, attempt)

    // When the agent grades, the userAnswer carries a natural-language description
    const res = applyGradeResult(store, onlineExam.id, 'att_online_1', {
      passed: true,
      summary: '全部正确',
      results: [
        { questionId: 'q1', correct: true, score: 1, userAnswer: 'A. 介词', comment: '答得好' },
        { questionId: 'q2', correct: true, score: 1, userAnswer: 'C. opened', comment: '时态谓语' },
      ],
    })

    expect(res.ok).toBe(true)
    const graded = examByIdInStore(res.store, onlineExam.id)!.attempts[0]
    expect(graded.status).toBe('graded')

    // Core assertion 1: the user's original answer is not polluted or overwritten
    expect(graded.answers[0].value).toEqual(['A'])
    expect(graded.answers[1].value).toEqual(['C'])

    // Core assertion 2: objective questions are graded correctly, full score of 2
    expect(graded.results?.[0].correct).toBe(true)
    expect(graded.results?.[0].score).toBe(1)
    expect(graded.results?.[1].correct).toBe(true)
    expect(graded.results?.[1].score).toBe(1)
  })
})






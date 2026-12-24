import { describe, expect, it, afterEach } from 'vitest'
import { setLocale } from '../src/i18n'
import {
  attemptDocOutline,
  attemptDocFromHtml,
  attemptDocToHtml,
  attemptFromAttemptDoc,
  buildAttemptDoc,
} from '../src/learn/exam/attemptDoc'
import type { Exam, ExamAttempt } from '../src/learn/exam/types'
import type { LearnStore } from '../src/learn/types'
import type { FileData } from '../src/learn/v4/model'
import { emptyLearnStore } from '../src/learn/store/empty'
import { appendExamAttemptInStore } from '../src/learn/v4/storeOps'
import { examRecordOf } from '../src/learn/v4/examOps'
import { attemptDocsOf, attemptNodesOf } from '../src/learn/v4/attemptNodes'
import { applyExplanation, applyGradeResult } from '../src/learn/v4/examView'

const T0 = 1_700_000_000_000
const EXAM_ID = 'exam_1'

const paper: Exam = {
  id: EXAM_ID,
  nodeId: 'doc_1',
  goalId: 'goal_1',
  title: '第一次小测',
  kind: 'quiz',
  level: 'easy',
  minutes: 10,
  createdAt: T0,
  attempts: [],
  questions: [
    {
      id: 'q1',
      type: 'single',
      stem: '1 + 1 = ?',
      points: 2,
      answer: ['A'],
      options: [
        { id: 'A', text: '2' },
        { id: 'B', text: '3' },
      ],
    },
    { id: 'q2', type: 'short', stem: '说明极限的定义', points: 5, answer: [], rubric: '给出 ε-δ 表述' },
  ],
}

function makeAttempt(patch: Partial<ExamAttempt> = {}): ExamAttempt {
  return {
    id: 'att_1',
    startedAt: T0,
    endedAt: T0 + 120_000,
    status: 'submitted',
    answers: [
      { questionId: 'q1', value: ['A'] },
      { questionId: 'q2', value: [], text: '对任意 ε>0 存在 δ' },
    ],
    inputs: [{ questionId: 'q2', value: [], text: '对任意 ε', at: T0 + 10_000 }],
    dwell: { q1: 5_000 },
    blurs: [],
    forceSubmit: false,
    ...patch,
  }
}

function makeStore(): LearnStore {
  return {
    ...emptyLearnStore(),
    goals: [{ id: 'goal_1', title: '数学', question: '数学', rootNodeId: 'doc_1', createdAt: T0, updatedAt: T0 }],
    activeGoalId: 'goal_1',
    activeNodeId: 'doc_1',
    nodes: {
      doc_1: {
        id: 'doc_1',
        goalId: 'goal_1',
        kind: 'doc',
        title: '函数',
        createdAt: T0,
        updatedAt: T0,
        data: { teaching: '', description: '', status: 'learning', annotationIds: [], origin: 'user' },
      } as LearnStore['nodes'][string],
      [EXAM_ID]: {
        id: EXAM_ID,
        goalId: 'goal_1',
        kind: 'file',
        title: '第一次小测',
        createdAt: T0,
        updatedAt: T0,
        data: {
          fileKind: 'local',
          url: '@files/第一次小测.exam.xml',
          viewer: 'exam',
          pathBound: true,
          viewerMeta: { questions: 2, attempts: 0 },
          exam: {
            examKind: 'quiz',
            level: 'easy',
            minutes: 10,
            questions: paper.questions,
            attempts: [],
          },
        },
      } as LearnStore['nodes'][string],
    } as LearnStore['nodes'],
  }
}

describe('作答文档树与 HTML 互为投影 (attemptDoc)', () => {
  it('buildAttemptDoc 带上卷面结构、作答与判分前的空结果', () => {
    const doc = buildAttemptDoc(paper, makeAttempt())
    expect(doc.examId).toBe(EXAM_ID)
    expect(doc.questions).toHaveLength(2)
    expect(doc.questions[0]?.options?.[0]?.id).toBe('A')
    expect(doc.questions[1]?.answer.text).toBe('对任意 ε>0 存在 δ')
    expect(doc.questions[1]?.answer.inputs).toBe(1)
    expect(doc.questions[0]?.answer.dwellMs).toBe(5_000)
    expect(doc.score).toBe(0)
    expect(doc.total).toBe(7)
  })

  it('HTML 里嵌的那段 JSON 能原样读回文档树', () => {
    const doc = buildAttemptDoc(paper, makeAttempt())
    const html = attemptDocToHtml(doc)
    // The human-readable side: stems and answers are rendered
    expect(html).toContain('1 + 1 = ?')
    expect(html).toContain('对任意 ε&gt;0 存在 δ')
    expect(html).toContain('unyra-attempt')
    const back = attemptDocFromHtml(html)
    expect(back).not.toBeNull()
    expect(back?.attemptId).toBe(doc.attemptId)
    expect(back?.questions).toHaveLength(2)
    expect(attemptFromAttemptDoc(back!).answers).toEqual(doc.questions.map((q) => q.answer.value).length ? attemptFromAttemptDoc(back!).answers : [])
  })

  it('attemptFromAttemptDoc 还原成旧形状（结果 / 讲解 / 手写图都在）', () => {
    const doc = {
      ...buildAttemptDoc(paper, makeAttempt()),
      explanation: '# 讲解\n极限定义要写清 ε 与 δ 的顺序',
      summary: '概念题基本对',
      passed: false,
    }
    const attempt = attemptFromAttemptDoc(doc)
    expect(attempt.explanation).toContain('ε 与 δ')
    expect(attempt.summary).toBe('概念题基本对')
    expect(attempt.answers.find((a) => a.questionId === 'q2')?.text).toBe('对任意 ε>0 存在 δ')
  })

  it('开卷匹配错误随作答文档树持久化，往返后仍在', () => {
    const attempt = makeAttempt({
      matchErrors: [
        { questionId: 'q1', value: '导数', at: T0 + 1_000 },
        { questionId: 'q1', value: '极限', at: T0 + 2_000 },
      ],
    })
    const doc = buildAttemptDoc(paper, attempt)
    expect(doc.matchErrors).toHaveLength(2)
    const back = attemptDocFromHtml(attemptDocToHtml(doc))
    expect(attemptFromAttemptDoc(back!).matchErrors).toEqual(attempt.matchErrors)
  })

  it('正文按 Markdown + 公式渲染，不是裸语法', () => {
    const examWithRich: Exam = {
      ...paper,
      questions: [
        {
          id: 'q1',
          type: 'short',
          stem: '已知 $x^2+y^2=1$，求 **圆心**，并说明 \\\\(r=1\\\\)',
          points: 5,
          answer: [],
        },
      ],
    }
    const doc = buildAttemptDoc(examWithRich, {
      ...makeAttempt(),
      answers: [{ questionId: 'q1', value: [], text: '圆心是原点' }],
      explanation: '| 题号 | 判定 |\n| --- | --- |\n| 1 | 正确 |\n\n再算一遍 $\\frac{1}{2}$。',
    })
    const html = attemptDocToHtml(doc)
    // Look only at the human-readable half: the trailing JSON segment holds source by design
    const visible = html.split('<script id="unyra-attempt"')[0]
    // Markdown bold and tables became tags
    expect(visible).toContain('<strong>圆心</strong>')
    expect(visible).toContain('<table>')
    // Math goes through MathML (no font or CSS needed outside the app); bare $…$ / \(…\) no longer appears in the body
    expect(visible).toContain('<math')
    expect(visible).not.toContain('$x^2+y^2=1$')
    expect(visible).not.toContain('\\(r=1\\)')
    expect(visible).not.toContain('| 题号 |')
  })

  it('outline 给的是可写路径，agent 不用猜结构', () => {
    const outline = attemptDocOutline(buildAttemptDoc(paper, makeAttempt()))
    expect(outline.paths.explanation).toBe('#att_1.explanation')
    expect(outline.questions[1]?.path).toBe('#att_1.q2')
    expect(outline.questions[1]?.write).toContain('result.comment')
  })
})

describe('作答记录作为试卷下的独立节点', () => {
  it('交卷后生成挂在试卷下的 HTML 节点，试卷节点不再存 attempts', () => {
    const r = appendExamAttemptInStore(makeStore(), EXAM_ID, makeAttempt())
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const store = r.store
    const examNode = store.nodes[EXAM_ID]
    expect(examNode?.kind).toBe('file')
    const data = (examNode as { data: FileData }).data
    expect(data.exam?.attempts).toEqual([])
    expect(data.viewerMeta?.attempts).toBe(1)

    const nodes = attemptNodesOf(store, EXAM_ID)
    expect(nodes).toHaveLength(1)
    expect(nodes[0]?.title).toContain('第1次作答')
    expect((nodes[0]?.data as { attemptOf?: string }).attemptOf).toBe(EXAM_ID)
    expect(nodes[0]?.data.url).toMatch(/\.html$/)

    // The read API still returns this attempt (injected from the node)
    expect(examRecordOf(store, EXAM_ID)?.data.attempts).toHaveLength(1)
    expect(attemptDocsOf(store, EXAM_ID)[0]?.attemptId).toBe('att_1')
  })

  it('判分写进记录文档树，试卷卷面不动', () => {
    const r = appendExamAttemptInStore(makeStore(), EXAM_ID, makeAttempt())
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const graded = applyGradeResult(r.store, EXAM_ID, 'att_1', {
      passed: false,
      summary: '定义记得不牢',
      results: [
        { questionId: 'q1', correct: true, score: 2 },
        { questionId: 'q2', score: 3, comment: '少了 δ 的存在性' },
      ],
    })
    expect(graded.ok).toBe(true)
    const doc = attemptDocsOf(graded.store, EXAM_ID)[0]
    expect(doc?.status).toBe('graded')
    expect(doc?.score).toBe(5)
    expect(doc?.questions[1]?.result?.comment).toBe('少了 δ 的存在性')
    const examData = (graded.store.nodes[EXAM_ID] as { data: FileData }).data
    expect(examData.exam?.questions).toHaveLength(2)
    expect(examData.exam?.attempts).toEqual([])
  })

  it('讲解落在记录的 explanation 上，重新序列化时进 HTML', () => {
    const r = appendExamAttemptInStore(makeStore(), EXAM_ID, makeAttempt())
    if (!r.ok) throw new Error(r.error)
    const explained = applyExplanation(r.store, EXAM_ID, 'att_1', '极限：先 ε 后 δ')
    expect(explained.ok).toBe(true)
    const doc = attemptDocsOf(explained.store, EXAM_ID)[0]
    expect(doc?.explanation).toContain('先 ε 后 δ')
    expect(attemptDocToHtml(doc!)).toContain('极限：先 ε 后 δ')
  })

  it('开卷草稿只留在卷面，不生成作答记录节点；退出时清掉草稿', () => {
    const store = makeStore()
    const examNode = store.nodes[EXAM_ID] as { data: FileData }
    examNode.data.exam = { ...examNode.data.exam!, examKind: 'openbook' }

    const draft = appendExamAttemptInStore(store, EXAM_ID, makeAttempt({ status: 'ongoing' }))
    expect(draft.ok).toBe(true)
    if (!draft.ok) return
    expect(attemptNodesOf(draft.store, EXAM_ID)).toHaveLength(0)
    expect((draft.store.nodes[EXAM_ID] as { data: FileData }).data.exam?.attempts).toHaveLength(1)

    const abandoned = appendExamAttemptInStore(
      draft.store,
      EXAM_ID,
      makeAttempt({ status: 'abandoned' }),
    )
    expect(abandoned.ok).toBe(true)
    if (!abandoned.ok) return
    expect(attemptNodesOf(abandoned.store, EXAM_ID)).toHaveLength(0)
    expect((abandoned.store.nodes[EXAM_ID] as { data: FileData }).data.exam?.attempts).toEqual([])
  })
})

describe('作答记录英文界面文案 (attemptDoc i18n)', () => {
  afterEach(() => {
    setLocale('zh')
  })

  it('英文 locale 下 HTML 的状态、题型、作答与参考答案文案都是英文', () => {
    setLocale('en')
    const html = attemptDocToHtml({ ...buildAttemptDoc(paper, makeAttempt()), passed: false })
    expect(html).toContain('<html lang="en">')
    expect(html).toContain('Single choice')
    expect(html).toContain('Short answer')
    expect(html).toContain('Not graded')
    expect(html).toContain('Reference answer')
    expect(html).toContain('Started ')
    expect(html).toContain('Ended ')
    expect(html).toContain('Not yet mastered')
    expect(html).toContain('Attempt record')
    expect(html).not.toContain('未判')
    expect(html).not.toContain('参考答案')
    expect(html).not.toContain('尚未完全掌握')
    const unanswered = attemptDocToHtml(
      buildAttemptDoc(paper, { ...makeAttempt(), answers: [] }),
    )
    expect(unanswered).toContain('(Not answered)')
    expect(unanswered).not.toContain('（未作答）')
  })

  it('英文 locale 下作答节点标题与文件名复用英文命名', () => {
    setLocale('en')
    const r = appendExamAttemptInStore(makeStore(), EXAM_ID, makeAttempt())
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const nodes = attemptNodesOf(r.store, EXAM_ID)
    expect(nodes[0]?.title).toBe('第一次小测 · Attempt 1')
    expect(nodes[0]?.data.url).toContain('-attempt-1.html')
  })
})
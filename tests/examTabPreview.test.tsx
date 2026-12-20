// @vitest-environment happy-dom
/**
 * Exam paper tab: read-only preview of the paper, with the sticky top-bar "开考" button opening
 * the standalone exam window. Pins down: no answer inputs / answers in the preview, start button
 * wiring, exam tabs never carry attemptIds, chip / tab-ref resolution for both exam node types.
 */
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ExamPaperPreview } from '../src/components/exam/ExamPaperPreview'
import { ExamTabPane } from '../src/components/learn/workspace/ExamTabPane'
import { tabRefFromChip } from '../src/learn/chipRef'
import { tabRefForNode } from '../src/learn/nodeTab'
import { tabTitle, viewOf } from '../src/learn/tabs'
import { hasDocFloat } from '../src/components/learn/workspace/panes'
import type { Exam } from '../src/learn/exam'
import type { LearnStore, LearnTab } from '../src/learn/types'

const NOW = 1700000000000

const exam: Exam = {
  id: 'e1',
  nodeId: 'd1',
  goalId: 'g1',
  title: '极限小测',
  kind: 'quiz',
  level: 'medium',
  minutes: 30,
  createdAt: NOW,
  attempts: [],
  questions: [
    {
      id: 'q1',
      type: 'single',
      stem: '极限的定义是？',
      options: [
        { id: 'A', text: 'ε-δ' },
        { id: 'B', text: '随便' },
      ],
      answer: ['A'],
      points: 2,
    },
    {
      id: 'q2',
      type: 'truefalse',
      stem: '单调有界数列必收敛。',
      answer: ['true'],
      points: 1,
    },
    {
      id: 'q3',
      type: 'short',
      stem: '请证明夹逼定理。',
      rubric: '参考答案只给阅卷人看',
      points: 5,
    },
  ],
}

function storeWithFileExam(): LearnStore {
  return {
    nodes: {
      d1: {
        id: 'd1',
        goalId: 'g1',
        kind: 'doc',
        title: '极限',
        createdAt: NOW,
        updatedAt: NOW,
        data: {},
      },
      f1: {
        id: 'f1',
        goalId: 'g1',
        kind: 'file',
        title: '极限小测',
        createdAt: NOW,
        updatedAt: NOW,
        data: {
          fileKind: 'local',
          url: '@files/极限小测.exam.xml',
          viewer: 'exam',
          exam: { examKind: 'quiz', level: 'medium', minutes: 30, questions: exam.questions, attempts: [] },
        },
      },
    },
    edges: [{ from: 'd1', to: 'f1', createdAt: 1 }],
    goals: [],
    activeGoalId: 'g1',
  } as unknown as LearnStore
}

let root: Root | null = null
let host: HTMLDivElement | null = null
function mount(ui: ReactElement) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(ui))
}
afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

describe('ExamPaperPreview', () => {
  it('顶部有开考按钮，正文只读展示题目与选项且不泄露答案/不放作答控件', () => {
    const onStart = vi.fn()
    mount(<ExamPaperPreview exam={exam} onStart={onStart} />)

    expect(host!.querySelector('[data-exam-preview-bar]')).toBeTruthy()
    const btn = host!.querySelector<HTMLButtonElement>('[data-exam-start]')
    expect(btn).toBeTruthy()
    expect(btn!.textContent).toContain('开考')
    expect(btn!.disabled).toBe(false)

    const text = host!.textContent ?? ''
    expect(text).toContain('极限小测')
    expect(text).toContain('极限的定义是？')
    expect(text).toContain('ε-δ')
    expect(text).toContain('单调有界数列必收敛')
    expect(text).toContain('请证明夹逼定理')
    expect(text).not.toContain('参考答案只给阅卷人看')
    expect(host!.querySelectorAll('input, textarea, select')).toHaveLength(0)
    expect(host!.querySelectorAll('button')).toHaveLength(1)
    expect(host!.querySelectorAll('[data-exam-preview-question]')).toHaveLength(3)

    act(() => btn!.click())
    expect(onStart).toHaveBeenCalledTimes(1)
  })

  it('空卷时开考按钮禁用，并提示还没有题目', () => {
    const onStart = vi.fn()
    mount(<ExamPaperPreview exam={{ ...exam, questions: [] }} onStart={onStart} />)
    const btn = host!.querySelector<HTMLButtonElement>('[data-exam-start]')!
    expect(btn.disabled).toBe(true)
    expect(host!.textContent).toContain('这份试卷还没有题目')
    act(() => btn.click())
    expect(onStart).not.toHaveBeenCalled()
  })

  it('消息内嵌预览模式（showStart=false）不画顶部栏与开考按钮，仍展示卷面', () => {
    mount(<ExamPaperPreview exam={exam} showStart={false} />)
    expect(host!.querySelector('[data-exam-preview-bar]')).toBeNull()
    expect(host!.querySelector('[data-exam-start]')).toBeNull()
    expect(host!.textContent).toContain('极限的定义是？')
  })

  it('试卷不存在时给出空态而不是崩溃', () => {
    mount(<ExamPaperPreview exam={null} />)
    expect(host!.textContent).toContain('这场试卷已经不在了')
  })
})

describe('ExamTabPane', () => {
  it('点击开考解析归属文档后调用开考入口', async () => {
    const store = storeWithFileExam()
    const set = vi.fn()
    const onToast = vi.fn()
    const onStartExam = vi.fn()
    // Legacy exam node path (kind:'exam') skips XML sync; host document resolves through the edge.
    const legacyStore = {
      ...store,
      nodes: {
        ...store.nodes,
        f1: {
          ...(store.nodes.f1 as object),
          kind: 'exam',
          data: { examKind: 'quiz', level: 'medium', minutes: 30, questions: exam.questions, attempts: [] },
        },
      },
    } as unknown as LearnStore
    mount(
      <ExamTabPane
        store={legacyStore}
        nodeId="f1"
        getLatest={() => legacyStore}
        set={set}
        onToast={onToast}
        onStartExam={onStartExam}
      />,
    )
    const btn = host!.querySelector<HTMLButtonElement>('[data-exam-start]')!
    await act(async () => {
      btn.click()
      await Promise.resolve()
    })
    expect(onStartExam).toHaveBeenCalledWith('d1', 'f1')
    expect(onToast).not.toHaveBeenCalled()
  })
})

describe('exam tab identity / chip resolution', () => {
  it('试卷节点与试卷文件节点都打开试卷预览 tab，不带 attemptId', () => {
    const store = storeWithFileExam()
    expect(tabRefForNode(store, store.nodes.f1)).toEqual({ kind: 'exam', nodeId: 'f1' })
    const legacy = {
      ...store,
      nodes: {
        ...store.nodes,
        e2: {
          id: 'e2',
          goalId: 'g1',
          kind: 'exam',
          title: '旧试卷',
          createdAt: NOW,
          updatedAt: NOW,
          data: exam,
        },
      },
    } as unknown as LearnStore
    expect(tabRefForNode(legacy, legacy.nodes.e2)).toEqual({ kind: 'exam', nodeId: 'e2' })
  })

  it('exam tab 强制只读 preview，不画 DocFloat；无 attemptId 时标题回落到「试卷」', () => {
    const ref = { kind: 'exam' as const, nodeId: 'e1' }
    const tab: LearnTab = { id: 'e:e1:', ref, createdAt: 1, view: 'source' }
    expect(viewOf(tab)).toBe('preview')
    expect(hasDocFloat({ tab, view: 'preview' } as never)).toBe(false)
    expect(tabTitle(ref, () => undefined)).toBe('试卷')
    expect(tabTitle({ ...ref, attemptId: 'a1' }, () => undefined)).toBe('试卷副本')
  })

  it('消息内引用 exam chip 解析为试卷 tab（不直接开考试窗口）', () => {
    const store = storeWithFileExam()
    const ref = tabRefFromChip(store, {
      type: 'exam',
      nodeId: 'f1',
      examId: 'f1',
      title: '极限小测',
    } as never)
    expect(ref).toEqual({ kind: 'exam', nodeId: 'f1' })
  })
})
// @vitest-environment happy-dom
/**
 * 拓扑浮层是 z-[80]，删除确认默认 z-[60] 会被整个盖住——
 * 用户看到的现象就是「点了删除完全没反应」。删除类确认必须抬到浮层之上。
 */
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { DeleteConfirms } from '../src/components/learn/workspace/DeleteConfirms'
import type { Exam } from '../src/learn/exam'

const exam = {
  id: 'e1',
  nodeId: 'd1',
  goalId: 'g1',
  title: '极限小测',
  kind: 'quiz',
  level: 'medium',
  minutes: 0,
  questions: [],
  attempts: [],
  createdAt: 1,
} as unknown as Exam

const noop = () => undefined

describe('删除确认框的层级', () => {
  it('试卷删除确认渲染在 z-[90]，高于拓扑浮层的 z-[80]', () => {
    const html = renderToStaticMarkup(
      <DeleteConfirms
        pendingDelete={null}
        commitRemoveNode={noop}
        onCancelRemoveNode={noop}
        pendingExamDelete={exam}
        examDeleteStage="final"
        commitRemoveExam={noop}
        onCancelExam={noop}
        pendingNoteDelete={null}
        commitRemoveNote={noop}
        onCancelNote={noop}
        pendingSuperDelete={null}
        commitRemoveSuperDoc={noop}
        onCancelSuper={noop}
      />,
    )
    expect(html).toContain('z-[90]')
    expect(html).toContain('删除试卷')
  })
})

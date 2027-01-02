/**
 * XML → node cache sync for exam file nodes:
 * legacy data whose card summary (viewerMeta) already lists questions but whose data.exam is
 * empty must be filled in before the exam starts.
 */
import { describe, expect, it, vi } from 'vitest'

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<exam version="1" kind="test" level="medium" minutes="30" title="机器学习小测">
  <question id="q1" type="single" points="5">
    <stem><![CDATA[版本空间是什么？]]></stem>
    <option id="A"><![CDATA[所有样本]]></option>
    <option id="B"><![CDATA[与训练集一致的假设集合]]></option>
    <answer>B</answer>
    <rubric><![CDATA[定义。]]></rubric>
  </question>
</exam>`

vi.mock('../../src/lib/localFiles', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/localFiles')>()
  return { ...actual, readLocalFile: async () => ({ ok: true as const, content: xml }) }
})

import { syncExamFileNode } from '../../src/learn/v4/examFileSync'
import { examsOfNode } from '../../src/learn/v4/examView'
import { emptyLearnStore } from '../../src/learn/store/empty'
import type { LearnStore } from '../../src/learn/types'
import type { NodeRecord } from '../../src/learn/v4/types'

function storeWithExam(title = '机器学习小测'): LearnStore {
  const store = emptyLearnStore()
  store.goals = [{ id: 'g1', title: '机器学习', question: '', rootNodeId: null, createdAt: 1, updatedAt: 1 }]
  const node = {
    id: 'f1',
    goalId: 'g1',
    kind: 'file',
    title,
    createdAt: 1,
    updatedAt: 1,
    data: {
      fileKind: 'local',
      url: 'C:/tmp/未命名试卷.exam.xml',
      viewer: 'exam',
      viewerMeta: { questions: 18, attempts: 0, examKind: 'test', level: 'medium', minutes: 30 },
      pathBound: true,
    },
  } as unknown as NodeRecord<'file'>
  store.nodes[node.id] = node as never
  return store
}

describe('syncExamFileNode', () => {
  it('viewerMeta 有 18 题、data.exam 为空时，用真实 XML 回填卷面', async () => {
    const r = await syncExamFileNode(storeWithExam(), 'f1')
    expect(r.ok, r.ok ? '' : r.error).toBe(true)
    if (!r.ok) return
    expect(r.changed).toBe(true)
    expect(r.questionCount).toBe(1)
    const node = r.store.nodes.f1 as unknown as NodeRecord<'file'>
    expect(node.data.exam?.questions).toHaveLength(1)
    expect(node.data.exam?.questions[0].stem).toContain('版本空间')
    expect(node.data.exam?.questions[0].answer).toEqual(['与训练集一致的假设集合'])
    expect(node.data.exam?.questions[0].tags).toEqual(['机器学习小测'])
    expect(node.data.viewerMeta?.questions).toBe(1)
    expect(node.data.contentEmpty).toBe(false)
    const bank = r.store.questionBank?.g1 ?? []
    expect(bank).toHaveLength(1)
    expect(bank[0]).toMatchObject({
      title: '版本空间是什么？',
      type: 'single',
      options: ['所有样本', '与训练集一致的假设集合'],
      answer: '与训练集一致的假设集合',
      tags: ['机器学习小测'],
    })
  })

  it('节点不是试卷文件时明确拒绝，不误改别的文件', async () => {
    const store = storeWithExam()
    const node = store.nodes.f1 as unknown as NodeRecord<'file'>
    node.data.viewer = undefined
    node.data.url = 'C:/tmp/a.md'
    const r = await syncExamFileNode(store, 'f1')
    expect(r.ok).toBe(false)
  })

  it('examsOfNode 直接用试卷文件节点 id 查询时返回该试卷本身', async () => {
    const r = await syncExamFileNode(storeWithExam(), 'f1')
    expect(r.ok, r.ok ? '' : r.error).toBe(true)
    if (!r.ok) return
    const exams = examsOfNode(r.store, 'f1')
    expect(exams).toHaveLength(1)
    expect(exams[0]).toMatchObject({ id: 'f1', title: '机器学习小测', kind: 'test', minutes: 30 })
    expect(exams[0].questions).toHaveLength(1)
  })
})

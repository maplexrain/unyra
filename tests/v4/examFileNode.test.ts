/**
 * Deletion regression for exam file nodes: after m9, exams are `kind:'file' + viewer:'exam'`,
 * deleting from the canvas / explorer must not fail to find the target using the old `kind:'exam'`.
 */
import { describe, expect, it } from 'vitest'
import { emptyLearnStore } from '../../src/learn/store/empty'
import { examRecordOf, examRecordsOf, toExam } from '../../src/learn/v4/examOps'
import { getExamsOfNode } from '../../src/learn/v4/selectors'
import { deleteNodeInStore } from '../../src/learn/v4/storeOps'
import type { ExamData } from '../../src/learn/v4/model'

const NOW = 1_700_000_000_000

function storeWithExam() {
  const store = emptyLearnStore()
  store.goals = [{ id: 'g1', title: '高数', question: '高数', rootNodeId: 'd1', createdAt: 1, updatedAt: 1 }]
  store.nodes.d1 = {
    id: 'd1',
    goalId: 'g1',
    kind: 'doc',
    title: '极限',
    createdAt: NOW,
    updatedAt: NOW,
    data: { teaching: '', description: '', status: 'learning', annotationIds: [], origin: 'user' },
  } as never
  const exam: ExamData = {
    examKind: 'quiz',
    level: 'medium',
    minutes: 0,
    questions: [
      {
        id: 'q1',
        type: 'single',
        stem: '1 + 1 = ?',
        options: [
          { id: 'A', text: '1' },
          { id: 'B', text: '2' },
        ],
        answer: ['B'],
        points: 1,
      },
    ],
    attempts: [],
  }
  store.nodes.e1 = {
    id: 'e1',
    goalId: 'g1',
    kind: 'file',
    title: '小测',
    createdAt: NOW,
    updatedAt: NOW,
    data: {
      fileKind: 'local',
      url: '@files/小测.exam.xml',
      pathBound: true,
      viewer: 'exam',
      exam,
      viewerMeta: { questions: 1, attempts: 0 },
    },
  } as never
  store.edges = [{ from: 'd1', to: 'e1', createdAt: NOW }]
  return store
}

describe('试卷文件节点', () => {
  it('exam 检测认 file + viewer=exam，toExam 能拿到题目和宿主', () => {
    const store = storeWithExam()
    const rec = examRecordOf(store, 'e1')
    expect(rec?.kind).toBe('exam')
    expect(examRecordsOf(store).map((e) => e.id)).toEqual(['e1'])
    expect(getExamsOfNode(store, 'd1').map((e) => e.id)).toEqual(['e1'])
    const exam = rec ? toExam(store, rec) : null
    expect(exam).toMatchObject({ id: 'e1', nodeId: 'd1', title: '小测', kind: 'quiz' })
    expect(exam?.questions).toHaveLength(1)
  })

  it('删除试卷文件节点真的从图里移除（用户侧删除不再被旧 kind 卡住）', () => {
    const store = storeWithExam()
    const del = deleteNodeInStore(store, 'e1')
    expect(del.ok).toBe(true)
    if (del.ok) {
      expect(del.store.nodes.e1).toBeUndefined()
      expect(del.store.edges.some((e) => e.to === 'e1')).toBe(false)
    }
  })
})

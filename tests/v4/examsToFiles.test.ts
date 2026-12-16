/**
 * m9: exams move from `kind:'exam'` nodes to `files/*.exam.xml`.
 * The paper goes into XML; ids / edges / coordinates / summary references / attempts
 * cache are all preserved in place.
 */
import { describe, expect, it } from 'vitest'
import type { MigrationContext } from '../../src/lib/migration/types'
import { examsToFilesMigration, migrateExamsToFiles } from '../../src/lib/migration/examsToFiles'
import type { NodeRecord, V4GraphSlice } from '../../src/learn/v4/types'
import type { ExamData } from '../../src/learn/v4/model'
import type { ExamAttempt } from '../../src/learn/exam'
import { memoryDisk, sliceWithGoal } from './helpers'

const NOW = 1700000000000

const attempt: ExamAttempt = {
  id: 'a1',
  startedAt: NOW,
  endedAt: NOW + 1000,
  status: 'submitted',
  answers: [{ questionId: 'q1', value: ['A'] }],
  inputs: [{ questionId: 'q1', value: ['A'], at: NOW }],
  dwell: { q1: 1200 },
  blurs: [],
  forceSubmit: false,
}

function examNode(id: string, title: string, data: Partial<ExamData> = {}): NodeRecord<'exam'> {
  const full: ExamData = {
    examKind: 'quiz',
    level: 'medium',
    minutes: 0,
    questions: [
      {
        id: 'q1',
        type: 'single',
        stem: '极限的定义？',
        options: [
          { id: 'A', text: 'ε-δ' },
          { id: 'B', text: '随便' },
        ],
        answer: ['A'],
        points: 2,
      },
    ],
    attempts: [attempt],
    ...data,
  }
  return {
    id,
    goalId: 'g1',
    kind: 'exam',
    title,
    createdAt: NOW,
    updatedAt: NOW,
    data: full,
  } as unknown as NodeRecord<'exam'>
}

describe('m9：试卷转 XML 文件', () => {
  it('保留 id / 边 / 坐标，卷面写 .exam.xml，attempts 留在节点缓存', () => {
    const base = sliceWithGoal()
    const state: V4GraphSlice = {
      ...base,
      nodes: {
        d1: {
          id: 'd1',
          goalId: 'g1',
          kind: 'doc',
          title: '极限',
          createdAt: NOW,
          updatedAt: NOW,
          data: { teaching: '', description: '', status: 'learning', annotationIds: [], origin: 'user' },
        },
        e1: examNode('e1', '极限小测'),
      },
      edges: [{ from: 'd1', to: 'e1', createdAt: NOW }],
      positions: { e1: { x: 10, y: 20 } },
    }

    const result = migrateExamsToFiles(state)
    expect(result.exams).toBe(1)
    expect(result.files).toHaveLength(1)
    expect(result.files[0].fileName).toMatch(/^极限小测-[a-z0-9]+\.exam\.xml$/)
    expect(result.files[0].rel).toBe(`goals/g1/files/${result.files[0].fileName}`)
    expect(result.files[0].content).toContain('<exam version="1"')
    expect(result.files[0].content).toContain('极限的定义？')
    expect(result.files[0].content).not.toContain(attempt.id)

    const next = result.state.nodes.e1 as NodeRecord<'file'>
    expect(next).toMatchObject({
      id: 'e1',
      kind: 'file',
      title: '极限小测',
      data: {
        fileKind: 'local',
        pathBound: true,
        viewer: 'exam',
      },
    })
    expect(next.data.url).toBe(`@files/${result.files[0].fileName}`)
    expect(next.data.exam?.attempts).toEqual([attempt])
    expect(next.data.viewerMeta).toMatchObject({ questions: 1, attempts: 1 })
    expect(result.state.edges).toEqual(state.edges)
    expect(result.state.positions).toEqual(state.positions)
  })

  it('空试卷也写合法的空壳 XML；重名文件自动让位', () => {
    const base = sliceWithGoal()
    const state: V4GraphSlice = {
      ...base,
      nodes: {
        e1: examNode('e1', '同名', { questions: [], attempts: [] }),
        e2: examNode('e2', '同名', { questions: [], attempts: [] }),
      },
      edges: [],
      positions: {},
    }
    const result = migrateExamsToFiles(state)
    expect(result.files).toHaveLength(2)
    expect(new Set(result.files.map((f) => f.fileName)).size).toBe(2)
    expect(result.files.every((f) => f.content.includes('<exam version="1"'))).toBe(true)
  })

  it('没有旧试卷时幂等，不改图', () => {
    const state = sliceWithGoal()
    const result = migrateExamsToFiles(state)
    expect(result.state).toBe(state)
    expect(result.files).toEqual([])
  })

  it('落盘时先写 XML 再写图，manifest 登记，第二次跳过', async () => {
    const disk = memoryDisk({
      'users/u1/goals/g1/manifest.json': {
        version: 4,
        goal: { id: 'g1', title: '高数', question: '高数', rootNodeId: 'd1', createdAt: 1, updatedAt: 1 },
        edges: [{ from: 'd1', to: 'e1', createdAt: 1 }],
        positions: { e1: { x: 10, y: 20 } },
        knowledge: [],
      },
      'users/u1/goals/g1/nodes/d1.json': {
        id: 'd1',
        goalId: 'g1',
        kind: 'doc',
        title: '极限',
        createdAt: 1,
        updatedAt: 1,
        data: { teaching: '', description: '', status: 'learning', annotationIds: [], origin: 'user' },
      },
      'users/u1/goals/g1/nodes/e1.json': examNode('e1', '极限小测') as unknown as Record<string, unknown>,
    })
    const ctx: MigrationContext = { uid: 'u1', userDir: 'users/u1', storage: disk.storage, log: () => {} }

    const res = await examsToFilesMigration.migrate(ctx)
    expect(res.ok, res.error).toBe(true)
    const files = [...disk.files.keys()].filter((k) => k.endsWith('.exam.xml'))
    expect(files).toHaveLength(1)
    const xml = await disk.storage.readText(files[0])
    expect(xml).toContain('极限的定义？')

    const manifest = await disk.storage.readJson<{
      version: number
      files: Array<{ fileName: string; hash: string }>
    }>('users/u1/goals/g1/files/manifest.json')
    expect(manifest?.version).toBe(1)
    expect(manifest?.files[0].fileName).toMatch(/\.exam\.xml$/)
    expect(manifest?.files[0].hash).toMatch(/^[0-9a-f]{64}$/)

    const node = await disk.storage.readJson<Record<string, unknown>>('users/u1/goals/g1/nodes/e1.json')
    expect(node).toMatchObject({ kind: 'file', data: { viewer: 'exam' } })

    const again = await examsToFilesMigration.migrate(ctx)
    expect(again.ok).toBe(true)
    expect(again.details).toContain('跳过')
  })
})

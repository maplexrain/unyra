import { describe, expect, it } from 'vitest'
import type { MigrationContext } from '../../src/lib/migration/types'
import {
  migrateSuperdocsClassroomsToFiles,
  superdocsClassroomsToFilesMigration,
} from '../../src/lib/migration/superdocsClassroomsToFiles'
import type { NodeRecord, V4GraphSlice } from '../../src/learn/v4/types'
import { memoryDisk, sliceWithGoal } from './helpers'

const NOW = 1700000000000

function superdocNode(id: string, title: string, html: string, goalId = 'g1'): NodeRecord {
  return {
    id,
    goalId,
    kind: 'superdoc',
    title,
    createdAt: NOW,
    updatedAt: NOW,
    data: { html, createdAt: NOW, updatedAt: NOW },
  } as unknown as NodeRecord
}

function classroomNode(id: string, title: string): NodeRecord {
  return {
    id,
    goalId: 'g1',
    kind: 'classroom',
    title,
    createdAt: NOW,
    updatedAt: NOW,
    data: {
      course: {
        courseId: 'c1',
        title,
        scenes: [
          {
            id: 's1',
            title: '开场',
            html: '<div id="stage">x</div>',
            actions: [{ type: 'speak', text: '你好' }],
          },
        ],
      },
    },
  } as unknown as NodeRecord
}

describe('m8：超级文档 / 课堂转文件', () => {
  it('保留 id / 边 / 坐标，HTML 带自描述标记，课堂落成 .lesson.xml', () => {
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
        s1: superdocNode('s1', '交互实验', '<html><head><title>x</title></head><body>正文</body></html>'),
        c1: classroomNode('c1', '导数课堂'),
      },
      edges: [
        { from: 'd1', to: 's1', createdAt: NOW },
        { from: 'd1', to: 'c1', createdAt: NOW },
      ],
      positions: { s1: { x: 10, y: 20 }, c1: { x: 30, y: 40 } },
    }

    const result = migrateSuperdocsClassroomsToFiles(state)
    expect(result.superdocs).toBe(1)
    expect(result.classrooms).toBe(1)
    expect(result.files.map((f) => f.rel)).toEqual([
      'goals/g1/files/superdocs/交互实验.html',
      'goals/g1/files/classrooms/导数课堂.lesson.xml',
    ])
    expect(result.files[0].content).toContain('<meta name="unyra-viewer" content="superdoc">')
    expect(result.files[1].content).toContain('<lesson version="1"')

    expect(result.state.nodes.s1).toMatchObject({
      id: 's1',
      kind: 'file',
      title: '交互实验',
      data: { fileKind: 'local', url: '@files/superdocs/交互实验.html', pathBound: true, viewer: 'superdoc' },
    })
    expect(result.state.nodes.c1).toMatchObject({
      id: 'c1',
      kind: 'file',
      data: { url: '@files/classrooms/导数课堂.lesson.xml', viewer: 'classroom' },
    })
    expect(result.state.edges).toEqual(state.edges)
    expect(result.state.positions).toEqual(state.positions)
  })

  it('空超级文档 / 空课堂也写合法壳；重名文件自动让位', () => {
    const base = sliceWithGoal()
    const state: V4GraphSlice = {
      ...base,
      nodes: {
        s1: superdocNode('s1', '同名', ''),
        s2: superdocNode('s2', '同名', ''),
        f1: {
          id: 'f1',
          goalId: 'g1',
          kind: 'file',
          title: '同名.html',
          createdAt: NOW,
          updatedAt: NOW,
          data: { fileKind: 'local', url: '@files/同名.html', pathBound: true },
        } as NodeRecord,
      },
      edges: [],
      positions: {},
    }
    const result = migrateSuperdocsClassroomsToFiles(state)
    expect(result.files.map((f) => f.fileName)).toEqual(['同名-2.html', '同名-3.html'])
    expect(result.files.every((f) => f.content.includes('unyra-viewer'))).toBe(true)
  })

  it('没有旧节点时幂等，不改图', () => {
    const state = sliceWithGoal()
    const result = migrateSuperdocsClassroomsToFiles(state)
    expect(result.state).toBe(state)
    expect(result.files).toEqual([])
  })

  it('落盘时先写正文再写图，manifest 登记，第二次跳过', async () => {
    const disk = memoryDisk({
      'users/u1/goals/g1/manifest.json': {
        version: 4,
        goal: { id: 'g1', title: '高数', question: '高数', rootNodeId: 'd1', createdAt: 1, updatedAt: 1 },
        edges: [{ from: 'd1', to: 's1', createdAt: 1 }],
        positions: { s1: { x: 10, y: 20 } },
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
      'users/u1/goals/g1/nodes/s1.json': superdocNode('s1', '交互实验', '<html><body>x</body></html>') as unknown as Record<string, unknown>,
    })
    const ctx: MigrationContext = { uid: 'u1', userDir: 'users/u1', storage: disk.storage, log: () => {} }

    const res = await superdocsClassroomsToFilesMigration.migrate(ctx)
    expect(res.ok, res.error).toBe(true)
    const html = await disk.storage.readText('users/u1/goals/g1/files/superdocs/交互实验.html')
    expect(html).toContain('unyra-viewer')

    const manifest = await disk.storage.readJson<{
      version: number
      files: Array<{ fileName: string; hash: string; size: number }>
    }>('users/u1/goals/g1/files/manifest.json')
    expect(manifest?.version).toBe(1)
    expect(manifest?.files[0]).toMatchObject({ fileName: '交互实验.html' })
    expect(manifest?.files[0].hash).toMatch(/^[0-9a-f]{64}$/)

    const node = await disk.storage.readJson<Record<string, unknown>>(
      'users/u1/goals/g1/nodes/s1.json',
    )
    expect(node).toMatchObject({ kind: 'file', data: { viewer: 'superdoc' } })

    const again = await superdocsClassroomsToFilesMigration.migrate(ctx)
    expect(again.ok).toBe(true)
    expect(again.details).toContain('跳过')
  })
})

import { describe, expect, it } from 'vitest'
import type { MigrationContext } from '../../src/lib/migration/types'
import { migrateNotesToFiles, notesToFilesMigration } from '../../src/lib/migration/notesToFiles'
import type { NodeRecord, V4GraphSlice } from '../../src/learn/v4/types'
import { memoryDisk, sliceWithGoal } from './helpers'

const NOW = 1700000000000

function legacyNote(id: string, title: string, content: string, goalId = 'g1'): NodeRecord {
  return {
    id,
    goalId,
    kind: 'note',
    title,
    createdAt: NOW,
    updatedAt: NOW,
    data: { content, format: 'markdown' },
  } as unknown as NodeRecord
}

describe('m7：笔记转文件、项目改目录', () => {
  it('保留节点 id / 边 / 坐标，把正文写成 files/notes 下的真实文件', () => {
    const base = sliceWithGoal()
    const doc: NodeRecord = {
      id: 'doc1',
      goalId: 'g1',
      kind: 'doc',
      title: '极限',
      createdAt: NOW,
      updatedAt: NOW,
      data: { teaching: '', description: '', status: 'learning', annotationIds: [], origin: 'user' },
    }
    const state: V4GraphSlice = {
      ...base,
      nodes: {
        doc1: doc,
        n1: legacyNote('n1', '错题本', '第一题'),
        n2: legacyNote('n2', '错题本', '第二题'),
        p1: {
          id: 'p1',
          goalId: 'g1',
          kind: 'project',
          title: '源码',
          createdAt: NOW,
          updatedAt: NOW,
          data: { path: 'src', pathKind: 'relative' },
        } as unknown as NodeRecord,
        f1: {
          id: 'f1',
          goalId: 'g1',
          kind: 'file',
          title: '已有.md',
          createdAt: NOW,
          updatedAt: NOW,
          data: { fileKind: 'local', url: '@files/错题本.md', pathBound: true },
        } as NodeRecord,
        g1: {
          id: 'g1',
          goalId: 'g1',
          kind: 'group',
          title: '归纳',
          createdAt: NOW,
          updatedAt: NOW,
          data: { memberIds: ['n1'] },
        } as NodeRecord,
      },
      edges: [{ from: 'doc1', to: 'n1', createdAt: NOW }],
      positions: { n1: { x: 10, y: 20 } },
    }

    const result = migrateNotesToFiles(state)
    expect(result.notes).toBe(2)
    expect(result.projects).toBe(1)

    // The first duplicate-name file yields to the existing notebook file
    expect(result.files.map((f) => f.rel)).toEqual([
      'goals/g1/files/notes/错题本-2.md',
      'goals/g1/files/notes/错题本-3.md',
    ])
    expect(result.files.map((f) => f.content)).toEqual(['第一题', '第二题'])

    // Node id unchanged; only kind/data change; edges, positions, and group refs stay as-is
    expect(result.state.nodes.n1).toMatchObject({
      id: 'n1',
      kind: 'file',
      title: '错题本',
      data: { fileKind: 'local', url: '@files/notes/错题本-2.md', pathBound: true },
    })
    expect(result.state.edges).toEqual(state.edges)
    expect(result.state.positions).toEqual(state.positions)
    expect(result.state.nodes.g1.data).toEqual({ memberIds: ['n1'] })

    // project → directory, data shape unchanged
    expect(result.state.nodes.p1).toMatchObject({ kind: 'directory', title: '源码', data: { path: 'src', pathKind: 'relative' } })
  })

  it('没有笔记 / 项目时幂等：不改图、不写文件', () => {
    const state = sliceWithGoal()
    const result = migrateNotesToFiles(state)
    expect(result.notes).toBe(0)
    expect(result.projects).toBe(0)
    expect(result.files).toEqual([])
    expect(result.state).toBe(state)
  })

  it('落盘时同步登记 files/manifest.json，重跑幂等', async () => {
    const disk = memoryDisk({
      'users/u1/goals/g1/manifest.json': {
        version: 4,
        goal: { id: 'g1', title: '高数', question: '高数', rootNodeId: 'd1', createdAt: 1, updatedAt: 1 },
        edges: [{ from: 'd1', to: 'n1', createdAt: 1 }],
        positions: { n1: { x: 10, y: 20 } },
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
      'users/u1/goals/g1/nodes/n1.json': legacyNote('n1', '错题本', '第一题') as unknown as Record<string, unknown>,
    })
    const ctx: MigrationContext = { uid: 'u1', userDir: 'users/u1', storage: disk.storage, log: () => {} }

    const res = await notesToFilesMigration.migrate(ctx)
    expect(res.ok, res.error).toBe(true)
    expect(await disk.storage.readText('users/u1/goals/g1/files/notes/错题本.md')).toBe('第一题')

    const manifest = await disk.storage.readJson<{
      version: number
      files: Array<{ fileName: string; size: number; hash: string; originalName: string }>
    }>('users/u1/goals/g1/files/manifest.json')
    expect(manifest?.version).toBe(1)
    expect(manifest?.files).toHaveLength(1)
    expect(manifest?.files[0]).toMatchObject({ fileName: '错题本.md', originalName: '错题本.md', size: 9 })
    expect(manifest?.files[0].hash).toMatch(/^[0-9a-f]{64}$/)

    const again = await notesToFilesMigration.migrate(ctx)
    expect(again.ok).toBe(true)
    expect(again.details).toContain('跳过')
  })
})

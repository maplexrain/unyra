/**
 * Step 6 migration: flatten outline nodes.
 *
 * Build a small real V4 graph (parent doc → outline → chapter / nested outline; plus one detached outline),
 * after running the migration assert one by one: child nodes reattach to the parent doc, outline node files are deleted, detached children are kept,
 * the original backup exists, and rerun is idempotent.
 */

import { describe, expect, it } from 'vitest'
import type { MigrationContext } from '../../src/lib/migration/types'
import { flattenOutlineLayer } from '../../src/lib/migration/flattenOutlines'
import { memoryDisk } from './helpers'

function doc(id: string, title: string) {
  return {
    id,
    goalId: 'g1',
    kind: 'doc',
    title,
    createdAt: 1,
    updatedAt: 1,
    data: { teaching: '', description: '', status: 'learning', origin: 'ai' },
  }
}

function outline(id: string, title: string, children: Array<{ key: string; title: string; summary: string }>) {
  return {
    id,
    goalId: 'g1',
    kind: 'outline',
    title,
    createdAt: 1,
    updatedAt: 1,
    data: { intro: '', children },
  }
}

function seed() {
  const manifest = {
    version: 4,
    goal: { id: 'g1', title: '高数', question: '高数', rootNodeId: 'd1', createdAt: 1, updatedAt: 1 },
    edges: [
      { from: 'd1', to: 'o1', createdAt: 1 },
      { from: 'o1', to: 'c1', slot: 'a', createdAt: 1 },
      { from: 'o1', to: 'o2', slot: 'b', createdAt: 1 },
      { from: 'o2', to: 'c3', slot: 'c', createdAt: 1 },
      { from: 'o1', to: 'c2', slot: 'd', createdAt: 1 },
      { from: 'o3', to: 'c4', createdAt: 1 },
    ],
    positions: {
      d1: { x: 0, y: 0 },
      o1: { x: 200, y: 0 },
      c1: { x: 400, y: 0 },
      o2: { x: 400, y: 100 },
      c3: { x: 600, y: 100 },
      c2: { x: 400, y: 200 },
      o3: { x: 200, y: 300 },
      c4: { x: 400, y: 300 },
    },
    knowledge: [],
  }
  return memoryDisk({
    'users/u1/goals/g1/manifest.json': manifest,
    'users/u1/goals/g1/nodes/d1.json': doc('d1', '高数'),
    'users/u1/goals/g1/nodes/o1.json': outline('o1', '目录', [
      { key: 'a', title: '极限', summary: '趋近' },
      { key: 'b', title: '导数', summary: '变化率' },
      { key: 'c', title: '嵌套', summary: '' },
    ]),
    'users/u1/goals/g1/nodes/c1.json': doc('c1', '极限'),
    'users/u1/goals/g1/nodes/o2.json': outline('o2', '子目录', [{ key: 'c', title: '嵌套', summary: '' }]),
    'users/u1/goals/g1/nodes/c3.json': doc('c3', '嵌套'),
    'users/u1/goals/g1/nodes/c2.json': doc('c2', '导数'),
    'users/u1/goals/g1/nodes/o3.json': outline('o3', '游离目录', []),
    'users/u1/goals/g1/nodes/c4.json': doc('c4', '游离章节'),
  })
}

function ctxOf(disk: ReturnType<typeof seed>): MigrationContext {
  return { uid: 'u1', userDir: 'users/u1', storage: disk.storage, log: () => {} }
}

describe('抹平大纲节点（step 6）', () => {
  it('子节点挂到顶层父节点，嵌套大纲递归上浮，游离子节点不造父边', async () => {
    const disk = seed()
    const res = await flattenOutlineLayer.migrate(ctxOf(disk))
    expect(res.ok, res.error).toBe(true)
    expect(res.step).toBe(6)
    expect(res.details).toContain('删除大纲 3 个')

    const manifest = await disk.storage.readJson<{ edges: Array<{ from: string; to: string; slot?: string }> }>(
      'users/u1/goals/g1/manifest.json',
    )
    expect(manifest?.edges).toEqual([
      { from: 'd1', to: 'c1', createdAt: 1 },
      { from: 'd1', to: 'c3', createdAt: 1 },
      { from: 'd1', to: 'c2', createdAt: 1 },
    ])
    expect(manifest?.edges.every((e) => e.slot === undefined)).toBe(true)

    for (const id of ['o1', 'o2', 'o3']) {
      expect(disk.files.has(`users/u1/goals/g1/nodes/${id}.json`)).toBe(false)
    }
    for (const id of ['c1', 'c2', 'c3', 'c4']) {
      expect(disk.files.has(`users/u1/goals/g1/nodes/${id}.json`)).toBe(true)
    }
    expect(disk.files.has('users/u1/goals/g1/nodes/c4.json')).toBe(true)

    const backup = await disk.storage.readJson<{ outlines: Array<{ id: string }> }>(
      'users/u1/goals/g1/legacy-outlines.json',
    )
    expect(backup?.outlines.map((o) => o.id).sort()).toEqual(['o1', 'o2', 'o3'])
  })

  it('重跑不产生新写入（幂等）', async () => {
    const disk = seed()
    const first = await flattenOutlineLayer.migrate(ctxOf(disk))
    expect(first.ok).toBe(true)
    const before = new Map(disk.files)
    const second = await flattenOutlineLayer.migrate(ctxOf(disk))
    expect(second.ok).toBe(true)
    expect(second.modifiedFiles).toEqual([])
    expect(disk.files).toEqual(before)
  })
})

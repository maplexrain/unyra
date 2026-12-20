/**
 * Deleting a file node also deletes the file on the real path: touches only the target files area,
 * and only when no other file node references the same path; workspace / external absolute paths
 * are untouched.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const removed: string[] = []
const writes: Array<{ rel: string; content: string }> = []
let manifestText: string | null = null

vi.mock('../../src/lib/native', () => ({
  native: () => ({
    storage: {
      remove: async (rel: string) => {
        removed.push(rel)
        return { ok: true as const }
      },
      read: async () => ({ ok: true as const, content: manifestText }),
      write: async (rel: string, content: string) => {
        writes.push({ rel, content })
        return { ok: true as const }
      },
    },
  }),
}))

import { deleteFileOfNode } from '../../src/learn/v4/fileNodeDelete'
import { setUserScope } from '../../src/lib/storage'
import { emptyLearnStore } from '../../src/learn/store/empty'
import type { NodeRecord } from '../../src/learn/v4/types'
import type { LearnStore } from '../../src/learn/types'

function fileNode(id: string, url: string, overrides: Record<string, unknown> = {}): NodeRecord<'file'> {
  return {
    id,
    goalId: 'g1',
    kind: 'file',
    title: id,
    createdAt: 1,
    updatedAt: 1,
    data: { fileKind: 'local', url, pathBound: true, ...overrides },
  } as unknown as NodeRecord<'file'>
}

function storeWith(...nodes: NodeRecord<'file'>[]): LearnStore {
  const store = emptyLearnStore()
  store.goals = [{ id: 'g1', title: '高数', question: '高数', rootNodeId: null, createdAt: 1, updatedAt: 1 }]
  for (const node of nodes) store.nodes[node.id] = node as never
  return store
}

beforeEach(() => {
  removed.length = 0
  writes.length = 0
  manifestText = JSON.stringify({
    version: 1,
    files: [
      { hash: 'h1', fileName: 'a.md', originalName: 'a.md', size: 1, createdAt: 1 },
      { hash: 'h2', fileName: 'b.md', originalName: 'b.md', size: 1, createdAt: 1 },
    ],
  })
  setUserScope('u1')
})

describe('deleteFileOfNode', () => {
  it('删掉目标 files 里的真实文件，并从 manifest 移除', async () => {
    const node = fileNode('f1', '@files/a.md')
    const ok = await deleteFileOfNode(storeWith(node), node)
    expect(ok).toBe(true)
    expect(removed).toEqual(['users/u1/goals/g1/files/a.md'])
    expect(writes).toHaveLength(1)
    expect(writes[0].rel).toBe('users/u1/goals/g1/files/manifest.json')
    expect(writes[0].content).not.toContain('"a.md"')
    expect(writes[0].content).toContain('"b.md"')
  })

  it('嵌套目录里的文件也按相对路径删除', async () => {
    manifestText = JSON.stringify({
      version: 1,
      files: [{ hash: 'h3', fileName: 'superdocs/x.html', originalName: 'x.html', size: 1, createdAt: 1 }],
    })
    const node = fileNode('f1', '@files/superdocs/x.html')
    const ok = await deleteFileOfNode(storeWith(node), node)
    expect(ok).toBe(true)
    expect(removed).toEqual(['users/u1/goals/g1/files/superdocs/x.html'])
    expect(writes[0].content).not.toContain('superdocs/x.html')
  })

  it('早期文件节点没有 fileKind 也按本地文件删除', async () => {
    const node = fileNode('f1', '@files/a.md', { fileKind: undefined })
    const ok = await deleteFileOfNode(storeWith(node), node)
    expect(ok).toBe(true)
    expect(removed).toEqual(['users/u1/goals/g1/files/a.md'])
  })

  it('同一路径被另一张文件卡引用时不删，避免抽走别人的文件', async () => {
    const a = fileNode('f1', '@files/a.md')
    const b = fileNode('f2', '@files/a.md')
    const ok = await deleteFileOfNode(storeWith(a, b), a)
    expect(ok).toBe(false)
    expect(removed).toEqual([])
  })

  it('legacy @workspace 别名归到 files 区后随文件节点删除；外部绝对路径 / 网页不碰', async () => {
    removed.length = 0
    const legacy = fileNode('f1', '@workspace/a.md')
    expect(await deleteFileOfNode(storeWith(legacy), legacy)).toBe(true)
    expect(removed).toEqual(['users/u1/goals/g1/files/a.md'])
    for (const url of ['C:/Users/me/a.md', 'https://example.com/a.md']) {
      removed.length = 0
      const node = fileNode('f1', url)
      expect(await deleteFileOfNode(storeWith(node), node)).toBe(false)
      expect(removed).toEqual([])
    }
  })
})

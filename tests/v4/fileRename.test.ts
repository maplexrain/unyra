/**
 * File node rename: four places stay in sync — title / real file / other reference cards / open
 * tabs.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const existing = new Set<string>()
const moves: Array<{ from: string; to: string }> = []

vi.mock('../../src/lib/native', () => ({
  native: () => ({
    files: {
      stat: async (path: string) => ({ ok: true as const, exists: existing.has(path) }),
      move: async (from: string, to: string) => {
        moves.push({ from, to })
        existing.delete(from)
        existing.add(to)
        return { ok: true as const }
      },
    },
  }),
}))

import { renameFileNodeInStore, renameTitleToFileName } from '../../src/learn/v4/fileRename'
import { tabKey } from '../../src/learn/tabs'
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
  store.docArea.groups[0].tabs.push({
    id: 'tab1',
    ref: { kind: 'local', path: 'C:/tmp/a.md', title: 'a.md', fileNodeId: 'f1', goalId: 'g1' },
  } as never)
  store.docArea.groups[0].active = 'tab1'
  return store
}

beforeEach(() => {
  existing.clear()
  moves.length = 0
  existing.add('C:/tmp/a.md')
})

describe('renameTitleToFileName', () => {
  it('用户没写后缀时继承旧文件的复合后缀', () => {
    expect(renameTitleToFileName('新笔记', 'a.md')).toBe('新笔记.md')
    expect(renameTitleToFileName('新试卷', 'a.exam.xml')).toBe('新试卷.exam.xml')
    expect(renameTitleToFileName('新课堂', 'a.lesson.xml')).toBe('新课堂.lesson.xml')
  })

  it('用户写完整文件名时按用户的来，不重复加后缀', () => {
    expect(renameTitleToFileName('新笔记.md', 'a.md')).toBe('新笔记.md')
    expect(renameTitleToFileName('新试卷.exam.xml', 'a.exam.xml')).toBe('新试卷.exam.xml')
  })
})

describe('renameFileNodeInStore', () => {
  it('把真实文件移到新名字，并同步节点 url / 标题 / 页签', async () => {
    const a = fileNode('f1', 'C:/tmp/a.md')
    const r = await renameFileNodeInStore(storeWith(a), 'f1', '新笔记')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(moves).toEqual([{ from: 'C:/tmp/a.md', to: 'C:/tmp/新笔记.md' }])
    expect(r.store.nodes.f1.title).toBe('新笔记.md')
    expect((r.store.nodes.f1 as NodeRecord<'file'>).data.url).toBe('C:/tmp/新笔记.md')
    const tab = r.store.docArea.groups.flatMap((g) => g.tabs).find((x) => x.ref.kind === 'local' && x.ref.fileNodeId === 'f1')
    expect(tab?.ref).toMatchObject({ kind: 'local', path: 'C:/tmp/新笔记.md', title: '新笔记.md' })
    expect(tab?.id).toBe(tabKey(tab!.ref))
    expect(r.store.docArea.groups[0].active).toBe(tab?.id)
  })

  it('结构文件改名后标题不带扩展名', async () => {
    existing.add('C:/tmp/a.exam.xml')
    const a = fileNode('f1', 'C:/tmp/a.exam.xml', { viewer: 'exam' })
    const r = await renameFileNodeInStore(storeWith(a), 'f1', '期中卷')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.absPath).toBe('C:/tmp/期中卷.exam.xml')
    expect(r.store.nodes.f1.title).toBe('期中卷')
  })

  it('重名时自动加 (2)，不覆盖已有文件', async () => {
    existing.add('C:/tmp/新笔记.md')
    const a = fileNode('f1', 'C:/tmp/a.md')
    const r = await renameFileNodeInStore(storeWith(a), 'f1', '新笔记')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.absPath).toBe('C:/tmp/新笔记 (2).md')
    expect((r.store.nodes.f1 as NodeRecord<'file'>).data.url).toBe('C:/tmp/新笔记 (2).md')
  })

  it('同一真实文件被多张卡引用时，其他卡的 url 一起换，标题不动', async () => {
    const a = fileNode('f1', 'C:/tmp/a.md')
    const b = fileNode('f2', 'C:/tmp/a.md')
    const r = await renameFileNodeInStore(storeWith(a, b), 'f1', '新笔记')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect((r.store.nodes.f2 as NodeRecord<'file'>).data.url).toBe('C:/tmp/新笔记.md')
    expect(r.store.nodes.f2.title).toBe('f2')
  })

  it('早期没有 fileKind 的文件节点仍按本地文件改名', async () => {
    const a = fileNode('f1', 'C:/tmp/a.md', { fileKind: undefined })
    const r = await renameFileNodeInStore(storeWith(a), 'f1', '新笔记')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(moves).toEqual([{ from: 'C:/tmp/a.md', to: 'C:/tmp/新笔记.md' }])
  })

  it('磁盘上原文件不在了就不动标题，返回可读错误', async () => {
    existing.delete('C:/tmp/a.md')
    const a = fileNode('f1', 'C:/tmp/a.md')
    const r = await renameFileNodeInStore(storeWith(a), 'f1', '新笔记')
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain('no longer exists')
  })

  it('并发同步已把源文件改到目标名时按幂等成功处理', async () => {
    existing.delete('C:/tmp/a.md')
    existing.add('C:/tmp/新笔记.md')
    const a = fileNode('f1', 'C:/tmp/a.md')
    const r = await renameFileNodeInStore(storeWith(a), 'f1', '新笔记')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(moves).toEqual([])
    expect(r.store.nodes.f1.title).toBe('新笔记.md')
    expect((r.store.nodes.f1 as NodeRecord<'file'>).data.url).toBe('C:/tmp/新笔记.md')
  })
})

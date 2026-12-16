/** Persistence commit facade: queue without writing to disk; real commits write incrementally per V4 node file. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LearnStore } from '../src/learn/types'

const mem = vi.hoisted(() => ({
  files: new Map<string, string>(),
  pending: new Map<string, { run: () => Promise<void>; runSync: () => unknown }>(),
  writes: 0,
  written: [] as string[],
}))

vi.mock('../src/lib/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/storage')>()
  return {
    ...actual,
    userRel: (uid: string, ...segs: string[]) => `users/${uid}/${segs.join('/')}`,
    readJson: async (rel: string) => (mem.files.has(rel) ? JSON.parse(mem.files.get(rel)!) : null),
    readText: async (rel: string) => mem.files.get(rel) ?? null,
    writeJson: async (rel: string, data: unknown) => { mem.writes++; mem.written.push(rel); mem.files.set(rel, JSON.stringify(data, null, 2) + '\n'); return true },
    writeText: async (rel: string, text: string) => { mem.writes++; mem.written.push(rel); mem.files.set(rel, text); return true },
    removePath: async (rel: string) => { mem.files.delete(rel); return true },
    listDir: async (rel: string) => {
      const prefix = rel + '/'
      const out = new Map<string, boolean>()
      for (const key of mem.files.keys()) {
        if (!key.startsWith(prefix)) continue
        const rest = key.slice(prefix.length)
        const name = rest.split('/')[0]
        if (name) out.set(name, rest.includes('/'))
      }
      return [...out].map(([name, dir]) => ({ name, dir }))
    },
    scheduleCommit: (_key: string, commit: { run: () => Promise<void>; runSync: () => unknown }) => { mem.pending.set(_key, commit) },
  }
})

import { emptyLearnStore } from '../src/learn/store/empty'
import { hydrateLearnStore, saveLearnStore } from '../src/learn/store/persist'

const UID = 'u1'
const P = (rel: string) => `users/${UID}/${rel}`
const NOW = 1700000000000

function doc(teaching: string): LearnStore['nodes'][string] {
  return { id: 'd1', goalId: 'g1', kind: 'doc', title: '微积分', createdAt: NOW, updatedAt: NOW, data: { teaching, description: '', status: 'learning', annotationIds: [], origin: 'user' } }
}

const D2: LearnStore['nodes'][string] = { ...doc('# 不动'), id: 'd2', title: '极限' }

function store(teaching = '# 正文'): LearnStore {
  return {
    ...emptyLearnStore(),
    goals: [{ id: 'g1', title: '微积分', rootNodeId: 'd1', question: '微积分', createdAt: NOW, updatedAt: NOW }],
    nodes: { d1: doc(teaching), d2: D2 },
  }
}

async function flush() {
  const job = mem.pending.get(`v4:${UID}`)
  expect(job).toBeDefined()
  await job!.run()
}

beforeEach(() => {
  mem.files.clear()
  mem.pending.clear()
  mem.writes = 0
  mem.written = []
})

describe('saveLearnStore 提交链', () => {
  it('排队那一刻不写盘，真正提交才写节点文件与 state.json', async () => {
    await hydrateLearnStore(UID)
    saveLearnStore(store())
    expect(mem.writes).toBe(0)
    expect(mem.pending.size).toBe(1)
    await flush()
    expect(mem.files.has(P('goals/g1/nodes/d1.json'))).toBe(true)
    expect(mem.files.has(P('state.json'))).toBe(true)
  })

  it('只改一个节点，只重写该节点文件与 state.json', async () => {
    await hydrateLearnStore(UID)
    saveLearnStore(store())
    await flush()
    mem.writes = 0
    mem.written = []
    mem.pending.clear()
    saveLearnStore(store('# 改过'))
    await flush()
    const nodeWrites = mem.written.filter((r) => r.includes('/nodes/'))
    expect(nodeWrites).toEqual([P('goals/g1/nodes/d1.json')])
    expect(mem.written.at(-1)).toBe(P('state.json'))
  })
  it('同步提交用同一套 V4 清单，state.json 在最后', async () => {
    await hydrateLearnStore(UID)
    saveLearnStore(store())
    await flush()
    expect(mem.written.some((r) => r.endsWith('goals/g1/nodes/d1.json'))).toBe(true)
    expect(mem.written.at(-1)?.endsWith('state.json')).toBe(true)
  })
})









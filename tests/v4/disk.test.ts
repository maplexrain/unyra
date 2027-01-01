/** V4 disk adapter: goals/{goalId} node files + incremental manifest persistence. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LearnStore } from '../../src/learn/types'

const mem = vi.hoisted(() => ({
  files: new Map<string, string>(),
  pending: new Map<string, { run: () => Promise<void>; runSync: () => unknown }>(),
}))

vi.mock('../../src/lib/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/storage')>()
  return {
    ...actual,
    userRel: (uid: string, ...segs: string[]) => `users/${uid}/${segs.join('/')}`,
    readJson: async (rel: string) => (mem.files.has(rel) ? JSON.parse(mem.files.get(rel)!) : null),
    readText: async (rel: string) => mem.files.get(rel) ?? null,
    writeJson: async (rel: string, data: unknown) => { mem.files.set(rel, JSON.stringify(data, null, 2) + '\n'); return true },
    writeText: async (rel: string, text: string) => { mem.files.set(rel, text); return true },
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

import { emptyLearnStore } from '../../src/learn/store/empty'
import { hydrateV4Disk, saveV4Disk } from '../../src/learn/v4/disk'

const UID = 'u1'
const NOW = 1700000000000
const P = (rel: string) => `users/${UID}/${rel}`

function doc(id: string, title: string, teaching = ''): LearnStore['nodes'][string] {
  return { id, goalId: 'g1', kind: 'doc', title, createdAt: NOW, updatedAt: NOW, data: { teaching, description: '', status: 'learning', annotationIds: [], origin: 'user' } }
}

function store(): LearnStore {
  return {
    ...emptyLearnStore(),
    goals: [{ id: 'g1', title: '微积分', rootNodeId: 'd1', question: '微积分', createdAt: NOW, updatedAt: NOW }],
    nodes: { d1: doc('d1', '微积分', '# 正文') },
    edges: [],
    structure: { g1: { version: 2, positions: { d1: { x: 0, y: 0 } } } },
  }
}

beforeEach(() => {
  mem.files.clear()
  mem.pending.clear()
})

describe('hydrateV4Disk：只读 goals/ + state.json', () => {
  it('节点文件与 manifest 组装成单节点表', async () => {
    mem.files.set(P('goals/g1/manifest.json'), JSON.stringify({ version: 4, goal: { id: 'g1', title: '微积分', rootNodeId: 'd1', question: '微积分', createdAt: NOW, updatedAt: NOW }, edges: [], positions: { d1: { x: 0, y: 0 } }, knowledge: [] }))
    mem.files.set(P('goals/g1/nodes/d1.json'), JSON.stringify(doc('d1', '微积分', '# 正文')))
    const loaded = await hydrateV4Disk(UID)
    expect(loaded?.store.nodes.d1).toMatchObject({ id: 'd1', kind: 'doc', title: '微积分' })
    expect(loaded?.store.goals[0].rootNodeId).toBe('d1')
  })

  it('没有 goals/ 时返回空库，不回落 V3 docs/', async () => {
    mem.files.set(P('docs/旧目录/node.json'), '{}')
    const loaded = await hydrateV4Disk(UID)
    expect(loaded?.store.nodes).toEqual({})
  })
})

describe('saveV4Disk：按引用算脏集', () => {
  async function flush() {
    const job = mem.pending.get(`v4:${UID}`)
    expect(job).toBeDefined()
    await job!.run()
  }

  it('改一个节点只写一个节点文件，manifest 不动', async () => {
    await hydrateV4Disk(UID)
    saveV4Disk(UID, store())
    await flush()
    expect(mem.files.has(P('goals/g1/nodes/d1.json'))).toBe(true)
    expect(mem.files.has(P('goals/g1/manifest.json'))).toBe(true)
    const before = mem.files.get(P('goals/g1/manifest.json'))
    mem.files.delete(P('goals/g1/nodes/d1.json'))
    const next = { ...store() }
    next.nodes = { d1: doc('d1', '微积分', '# 改过') }
    saveV4Disk(UID, next)
    await flush()
    expect(mem.files.has(P('goals/g1/nodes/d1.json'))).toBe(true)
    expect(mem.files.get(P('goals/g1/manifest.json'))).toBe(before)
  })

  it('无 goalId 的私聊与独立群聊会话落盘到对应 agent 的 agents/{id}/chat.json，重载后恢复', async () => {
    await hydrateV4Disk(UID)
    const directConv = { id: 'direct-1', voice: 'tutor' as const, messages: [], createdAt: NOW, updatedAt: NOW + 1, title: '私聊' }
    const groupConv = { id: 'cv:tutor:g-independent', voice: 'tutor' as const, groupId: 'g-independent', messages: [], createdAt: NOW, updatedAt: NOW + 2 }
    const coachConv = { id: 'direct-coach', voice: 'tutor' as const, agentId: 'coach', messages: [], createdAt: NOW, updatedAt: NOW + 3 }
    saveV4Disk(UID, { ...store(), conversations: [directConv, groupConv, coachConv], activeConversationId: 'direct-1' })
    await flush()
    const tutorSaved = JSON.parse(mem.files.get(P('agents/tutor/chat.json'))!)
    expect(tutorSaved.conversations.map((c: { id: string }) => c.id)).toEqual(['direct-1', 'cv:tutor:g-independent'])
    const coachSaved = JSON.parse(mem.files.get(P('agents/coach/chat.json'))!)
    expect(coachSaved.conversations.map((c: { id: string }) => c.id)).toEqual(['direct-coach'])
    expect(mem.files.has(P('agents/chat.json'))).toBe(false)

    const loaded = await hydrateV4Disk(UID)
    expect(loaded?.store.conversations.map((c) => c.id)).toEqual(
      expect.arrayContaining(['direct-1', 'cv:tutor:g-independent', 'direct-coach']),
    )
    expect(loaded?.store.activeConversationId).toBe('direct-1')

    saveV4Disk(UID, { ...loaded!.store, conversations: [], activeConversationId: null })
    await flush()
    expect(mem.files.has(P('agents/tutor/chat.json'))).toBe(false)
    expect(mem.files.has(P('agents/coach/chat.json'))).toBe(false)
  })

  it('删节点同时删文件并从 manifest 的坐标表消失', async () => {
    await hydrateV4Disk(UID)
    saveV4Disk(UID, store())
    await flush()
    const next = { ...store(), nodes: {}, goals: [{ ...store().goals[0], rootNodeId: null }] }
    saveV4Disk(UID, next)
    await flush()
    expect(mem.files.has(P('goals/g1/nodes/d1.json'))).toBe(false)
    const manifest = JSON.parse(mem.files.get(P('goals/g1/manifest.json'))!)
    expect(manifest.positions.d1).toBeUndefined()
  })
})


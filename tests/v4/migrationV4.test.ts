/**
 * End-to-end acceptance for step 5 migration: build a V3 disk with "all 9 node kinds +
 * outline slots + detached notes + dangling exams + classroom + resource directory", run
 * `v4FlatGraph.migrate`, then check the V4 disk's shape and topology one by one.
 */

import { describe, expect, it } from 'vitest'
import type { MigrationContext } from '../../src/lib/migration/types'
import { v4FlatGraph } from '../../src/lib/migration/v4FlatGraph'
import { memoryDisk } from './helpers'

const EXAM = { id: 'e1', title: '第一章测验', nodeId: 'd1', kind: 'quiz', level: 'easy', minutes: 0, questions: [], attempts: [] }
const COURSE = { courseId: 'crs1', title: '切线', scenes: [{ id: 's1', title: '开场', html: '<div id="a"></div>', actions: [{ type: 'speak', text: '看这条切线' }] }] }

function v3Disk() {
  return memoryDisk({
    'users/u1/docs/高数/goal.json': { version: 1, id: 'g1', title: '高数', question: '高数', rootNodeId: 'd1', createdAt: 1000, updatedAt: 2000 },
    'users/u1/docs/高数/高数.node.json': {
      version: 3,
      id: 'd1',
      type: 'doc',
      title: '高数',
      key: '高数',
      description: '整门课',
      status: 'learning',
      origin: 'ai',
      createdAt: 1000,
      updatedAt: 2000,
      annotations: [{ term: '极限', body: '趋近', kind: 'understand' }],
      dependencies: [{ to: 'd2', createdAt: 1100, portKey: '极限' }],
      parts: [
        { kind: 'teaching', format: 'markdown', body: '# 高数' },
        { kind: 'outline', format: 'json', body: { intro: '先看极限', children: [{ key: '极限', title: '极限', summary: '趋近' }, { key: '连续', title: '连续', summary: '不断' }], updatedAt: 1500 } },
        { kind: 'note', id: 'n1', name: '笔记A', format: 'markdown', body: '内容', createdAt: 1200, updatedAt: 1300 },
        { kind: 'superdoc', id: 's1', name: '互动', format: 'html', body: '<h1>hi</h1>', createdAt: 1200, updatedAt: 1300 },
        { kind: 'exam', name: 'e1', format: 'json', body: EXAM },
      ],
      goal: { id: 'g1', question: '高数', createdAt: 1000, updatedAt: 2000 },
    },
    'users/u1/docs/高数/极限/极限.node.json': {
      version: 3,
      id: 'd2',
      type: 'doc',
      title: '极限',
      key: '极限',
      description: '',
      status: 'learning',
      origin: 'ai',
      createdAt: 1100,
      updatedAt: 1200,
      annotations: [],
      dependencies: [],
      parts: [{ kind: 'teaching', format: 'markdown', body: '# 极限' }],
    },
    'users/u1/docs/高数/outlines.json': { version: 1, outlines: [{ id: 'of1', goalId: 'g1', title: '分类层', intro: '', children: [], createdAt: 1200, updatedAt: 1200 }], edges: [] },
    'users/u1/docs/高数/video-nodes.json': { version: 1, nodes: [{ id: 'v1', goalId: 'g1', videoId: null, input: 'https://example.com/v', title: '视频', confirmed: false, createdAt: 1200, updatedAt: 1200 }], edges: [] },
    'users/u1/docs/高数/projects.json': { version: 1, projects: [{ id: 'p1', goalId: 'g1', path: 'src/ch1', title: '项目', createdAt: 1200, updatedAt: 1200 }] },
    'users/u1/docs/高数/file-nodes.json': {
      version: 1,
      nodes: [{ id: 'f1', goalId: 'g1', fileKind: 'web', url: 'https://example.com/doc', title: '网页', createdAt: 1200, updatedAt: 1200 }],
      edges: [{ from: 'd1', to: 'f1', createdAt: 1200 }],
    },
    'users/u1/docs/高数/classrooms.json': { version: 1, classrooms: [{ id: 'c1', goalId: 'g1', title: '课堂', course: COURSE, createdAt: 1200, updatedAt: 1200 }], edges: [] },
    'users/u1/docs/高数/detached.json': { version: 1, notes: [{ id: 'n2', name: '游离笔记', content: 'x', createdAt: 1200, updatedAt: 1200 }], superdocs: [] },
    'users/u1/docs/高数/knowledge.json': { version: 1, items: [{ id: 'k1', term: '极限', summary: '趋近', sourceNodeId: 'd1' }] },
    'users/u1/docs/高数/structure.json': { version: 2, positions: { d1: { x: 0, y: 0 }, 'o:d1': { x: 200, y: 0 }, n1: { x: 400, y: 0 }, 'entry:d1': { x: -200, y: 0 }, s1: { x: 400, y: 100 } } },
    'users/u1/docs/高数/chat.json': { version: 1, conversations: [{ id: 'c1', goalId: 'g1', title: '聊天', messages: [], createdAt: 1, updatedAt: 1, files: [{ name: 'x', rel: 'docs/高数/static/x.txt' }] }] },
    'users/u1/docs/高数/mind.json': { version: 1, minds: [{ id: 'm1', text: '记住极限', createdAt: 1, updatedAt: 1 }] },
    'users/u1/docs/高数/method.json': { version: 1, methods: [{ id: 'fn1', name: 'drawTangent', code: 'function drawTangent() {}', createdAt: 1, updatedAt: 1 }] },
    'users/u1/docs/高数/workflow.json': { version: 1, workflows: [{ id: 'w1', title: '求导流程', steps: [], createdAt: 1 }] },
    'users/u1/docs/高数/tmp.json': { version: 1, entries: { limit: { value: 1, expiresAt: 0 } } },
    'users/u1/docs/高数/极限/tmp.json': { version: 1, entries: { eps: { value: 0.01, expiresAt: 0 } } },
    'users/u1/docs/高数/static/x.txt': 'asset',
    'users/u1/docs/高数/static/manifest.json': { version: 1, resources: [{ uuid: 'x', name: 'x.txt', ext: 'txt', type: 'text', createdAt: 1, updatedAt: 1, bytes: 5, hash: '' }] },
    'users/u1/docs/高数/workspace/root.txt': 'root ws',
    'users/u1/docs/高数/极限/workspace/a.txt': 'ws',
    'users/u1/exams/e9.json': { ...EXAM, id: 'e9', title: '游离卷', questions: [] },
    'users/u1/state.json': {
      docArea: {
        layout: { kind: 'group', group: 'main' },
        groups: [
          {
            id: 'main',
            active: 'legacy:note',
            tabs: [
              { id: 'legacy:note', ref: { kind: 'note', nodeId: 'd1', note: '笔记A' } },
              { id: 'legacy:super', ref: { kind: 'super', nodeId: 'd1', name: '互动' } },
              { id: 'legacy:exam', ref: { kind: 'exam', nodeId: 'd1', examId: 'e1' } },
              { id: 'legacy:outline', ref: { kind: 'outline', outlineId: 'o:d1' } },
            ],
          },
        ],
        focus: 'main',
      },
      favorites: [
        { kind: 'note', nodeId: 'd1', note: '笔记A', at: 1 },
        { kind: 'exam', nodeId: 'e1', examId: 'e1', at: 2 },
      ],
      drafts: { 'legacy:note': { nodeId: 'n1', text: '未保存', updatedAt: 1 } },
      docScroll: { 'legacy:note': 12 },
    },
  })
}

function ctxOf(disk: ReturnType<typeof v3Disk>): MigrationContext {
  return { uid: 'u1', userDir: 'users/u1', storage: disk.storage, log: () => {} }
}

describe('V4 迁移（step 5）', () => {
  it('9 种节点、边、坐标、资源目录全部搬到位', async () => {
    const disk = v3Disk()
    const res = await v4FlatGraph.migrate(ctxOf(disk))
    expect(res.ok, res.error).toBe(true)
    expect(res.step).toBe(5)

    const manifest = await disk.storage.readJson<{ version: number; goal: { rootNodeId: string }; edges: Array<{ from: string; to: string; slot?: string }>; positions: Record<string, unknown> }>('users/u1/goals/g1/manifest.json')
    expect(manifest).toBeTruthy()
    expect(manifest?.version).toBe(4)
    expect(manifest?.goal.rootNodeId).toBe('d1')

    const nodeKeys = [...disk.files.keys()].filter((k) => k.startsWith('users/u1/goals/g1/nodes/'))
    expect(nodeKeys).toHaveLength(13)
    const kinds = new Set<string>()
    for (const key of nodeKeys) {
      const node = JSON.parse(disk.files.get(key) as string) as { id: string; kind: string; title: string; goalId: string }
      kinds.add(node.kind)
      expect(node.id).toBe(key.split('/').pop()?.replace('.json', ''))
      expect(node.id).not.toContain(':')
      expect(node.goalId).toBe('g1')
    }
    expect([...kinds].sort()).toEqual(['classroom', 'directory', 'doc', 'exam', 'file', 'note', 'outline', 'superdoc', 'video'])

    // Possessed outline: doc → outline; then outline → d2 with slot (in V3, d1 voiced it)
    const docNode = [...disk.files.entries()].find(([k]) => k.startsWith('users/u1/goals/g1/nodes/') && JSON.parse(disk.files.get(k) as string).kind === 'doc' && JSON.parse(disk.files.get(k) as string).title === '高数')
    const outlineId = JSON.parse(docNode?.[1] as string).id
    const outlineNode = [...disk.files.entries()].find(([k]) => k.includes('/nodes/') && JSON.parse(disk.files.get(k) as string).kind === 'outline' && JSON.parse(disk.files.get(k) as string).title === '高数')
    const outlineNodeId = JSON.parse(outlineNode?.[1] as string).id
    const edgeToOutline = manifest?.edges.some((e) => e.from === outlineId && e.to === outlineNodeId)
    const slotEdge = manifest?.edges.find((e) => e.to === 'd2')
    expect(edgeToOutline).toBe(true)
    expect(slotEdge?.from).toBe(outlineNodeId)
    expect(slotEdge?.slot).toBe('极限')

    // Positions: entry dropped, o:d1 replaced by a new uuid, the rest stay
    const positions = Object.keys(manifest?.positions ?? {})
    expect(positions).toHaveLength(4)
    expect(positions).toContain('d1')
    expect(positions).toContain(outlineNodeId)
    expect(positions.some((k) => k.startsWith('entry:'))).toBe(false)

    // Detached note has no upstream
    expect(manifest?.edges.some((e) => e.to === 'n2')).toBe(false)
    // Migration trace: old o: id → new id
    const legacy = (JSON.parse(disk.files.get('users/u1/goals/g1/manifest.json') as string) as { legacyIdMap?: Record<string, string> }).legacyIdMap
    expect(legacy?.['o:d1']).toBe(outlineNodeId)

    // state.json UI state also converted to plain nodeId in one pass: the old note/name/examId/outlineId no longer appear
    const state = JSON.parse(disk.files.get('users/u1/state.json') as string) as {
      docArea: { groups: Array<{ active: string; tabs: Array<{ ref: Record<string, unknown> }> }> }
      favorites: Array<Record<string, unknown>>
      drafts: Record<string, { nodeId: string }>
      docScroll: Record<string, number>
    }
    const refs = state.docArea.groups[0]!.tabs.map((t) => t.ref)
    expect(refs[0]).toEqual({ kind: 'note', nodeId: 'n1' })
    expect(refs[1]).toEqual({ kind: 'super', nodeId: 's1' })
    expect(refs[2]).toEqual({ kind: 'exam', nodeId: 'e1' })
    expect(refs[3]).toEqual({ kind: 'outline', nodeId: outlineNodeId })
    expect(state.docArea.groups[0]!.active).toBe('n:n1')
    expect(state.favorites[0]).toMatchObject({ kind: 'note', nodeId: 'n1' })
    expect(state.favorites[1]).toMatchObject({ kind: 'exam', nodeId: 'e1' })
    expect(state.drafts['n:n1']?.nodeId).toBe('n1')
    expect(state.docScroll['n:n1']).toBe(12)

    // Binary directory moved by UUID
    expect(disk.files.has('users/u1/goals/g1/static/x.txt')).toBe(true)
    expect(disk.files.has('users/u1/goals/g1/static/manifest.json')).toBe(true)
    expect(disk.files.has('users/u1/goals/g1/workspaces/d2/a.txt')).toBe(true)
    // The root node's workspace also sits under the target directory, no longer mistaken for a subdirectory
    expect(disk.files.has('users/u1/goals/g1/workspaces/d1/root.txt')).toBe(true)

    // Goal-level attached files: fixed filenames + rewrite of old paths in chat
    const chat = disk.files.get('users/u1/goals/g1/chat.json') as string
    expect(chat).toContain('goals/g1/static/x.txt')
    expect(chat).not.toContain('docs/高数/static/x.txt')
    expect(disk.files.has('users/u1/goals/g1/mind.json')).toBe(true)
    const mind = JSON.parse(disk.files.get('users/u1/goals/g1/mind.json') as string) as {
      version: number
      work: Record<string, Array<{ uuid: string }>>
    }
    expect(mind.version).toBe(3)
    expect(mind.work.tutor?.[0]?.uuid).toBe('m1')
    expect(disk.files.has('users/u1/goals/g1/method.json')).toBe(true)
    expect(disk.files.has('users/u1/goals/g1/workflow.json')).toBe(true)
    const tmp = JSON.parse(disk.files.get('users/u1/goals/g1/tmp.json') as string) as { nodes: Record<string, unknown> }
    expect(Object.keys(tmp.nodes).sort()).toEqual(['d1', 'd2'])
    // Old data kept as-is (reversible)
    expect(disk.files.has('users/u1/docs/高数/goal.json')).toBe(true)
    expect(disk.files.has('users/u1/docs/高数/高数.node.json')).toBe(true)
  })

  it('幂等：已有 V4 数据时整步跳过', async () => {
    const disk = v3Disk()
    const first = await v4FlatGraph.migrate(ctxOf(disk))
    expect(first.ok).toBe(true)
    const before = disk.files.get('users/u1/goals/g1/manifest.json')

    const second = await v4FlatGraph.migrate(ctxOf(disk))
    expect(second.ok).toBe(true)
    expect(second.details).toContain('跳过')
    expect(second.modifiedFiles).toEqual([])
    expect(disk.files.get('users/u1/goals/g1/manifest.json')).toBe(before)
  })

  it('空用户：没有 V3 目标时什么都不写', async () => {
    const disk = memoryDisk()
    const res = await v4FlatGraph.migrate(ctxOf(disk))
    expect(res.ok).toBe(true)
    expect(res.modifiedFiles).toEqual([])
    expect([...disk.files.keys()].filter((k) => k.includes('/goals/')).length).toBe(0)
  })
})


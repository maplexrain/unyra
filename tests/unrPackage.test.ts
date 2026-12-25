import { describe, expect, it } from 'vitest'
import type { LearnStore } from '../src/learn/types'
import { emptyLearnStore } from '../src/learn/store/empty'
import {
  exportGoalToUnr,
  importGoalFromPackage,
  parseUnrPackage,
  sanitizeGoalForExport,
  UNR_MAGIC,
  UNR_VERSION,
} from '../src/learn/export/unrPackage'

function createSampleStore(): LearnStore {
  const goalId = 'g-calc-101'
  const rootNodeId = 'n-limits'
  const subNodeId = 'n-squeeze'
  const examId = 'ex-limits-1'
  const now = 1000
  return {
    ...emptyLearnStore(),
    goals: [{ id: goalId, title: '微积分导论', rootNodeId, question: '如何理解极限与微积分？', createdAt: now, updatedAt: 2000 }],
    knowledge: {
      [goalId]: [{
        id: 'a-1',
        term: 'ε-δ',
        summary: '柯西对极限的严格化定义',
        sourceNodeId: rootNodeId,
        sourceTitle: '极限概念',
        createdAt: now,
        annotation: { id: 'a-1', term: 'ε-δ', body: '柯西对极限的严格化定义', kind: 'understand' },
      }],
    },
    nodes: {
      [rootNodeId]: {
        id: rootNodeId, goalId, kind: 'doc', title: '极限概念', createdAt: now, updatedAt: 2000,
        data: {
          teaching: '# 极限概念\n\n极限思想是一切微积分的基石。', description: '极限是微积分的基础', status: 'mastered',
          annotationIds: ['a-1'], origin: 'ai',
        },
      },
      [subNodeId]: { id: subNodeId, goalId, kind: 'doc', title: '夹逼准则', createdAt: 1100, updatedAt: 2100, data: { teaching: '两边夹住...', description: '夹逼定理', status: 'learning', annotationIds: [], origin: 'user' } },
      'note-1': { id: 'note-1', goalId, kind: 'file', title: '重点资料.md', createdAt: 1010, updatedAt: 1020, data: { fileKind: 'local', url: '@files/notes/重点资料.md', pathBound: true } },
      'sd-1': { id: 'sd-1', goalId, kind: 'superdoc', title: '极限可视化', createdAt: 1030, updatedAt: 1040, data: { html: '<canvas id="plot"></canvas>' } },
      [examId]: {
        id: examId, goalId, kind: 'exam', title: '极限阶段测验', createdAt: 1500, updatedAt: 1500,
        data: {
          examKind: 'quiz', level: 'medium', minutes: 15,
          questions: [{ id: 'q1', type: 'single' as const, stem: 'sin(x)/x 在 x->0 时的极限是？', options: [{ id: 'opt1', text: '0' }, { id: 'opt2', text: '1' }], answer: ['opt2'], points: 10 }],
          attempts: [{
            id: 'att-1', startedAt: 1600, endedAt: 1700, status: 'graded' as const, answers: [{ questionId: 'q1', value: ['opt2'] }],
            inputs: [{ questionId: 'q1', value: ['opt2'], at: 1650 }], dwell: { q1: 50000 }, blurs: [{ start: 1620, ms: 3000 }], forceSubmit: false,
            passed: true, summary: '完全答对', explanation: '做得很好',
          }],
        },
      },
      'det-note-1': { id: 'det-note-1', goalId, kind: 'file', title: '草稿.md', createdAt: 100, updatedAt: 200, data: { fileKind: 'local', url: '@files/notes/草稿.md', pathBound: true } },
    },
    edges: [
      { from: rootNodeId, to: subNodeId, createdAt: 1200 },
      { from: rootNodeId, to: 'note-1', createdAt: 1260 },
      { from: rootNodeId, to: 'sd-1', createdAt: 1270 },
      { from: rootNodeId, to: examId, createdAt: 1280 },
    ],
    structure: {
      [goalId]: {
        version: 2,
        positions: { [rootNodeId]: { x: 100, y: 150, note: '核心' }, [subNodeId]: { x: 300, y: 150 }, [examId]: { x: 500, y: 150 } },
      },
    },
    conversations: [{ id: 'c-secret', goalId, title: '私密提问', createdAt: now, updatedAt: 2000, messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: '这是我的个人隐私提问，绝对不能泄露' }], ts: now }] }],
    activeGoalId: goalId, activeNodeId: rootNodeId, activeConversationId: 'c-secret',
    relay: { [goalId]: { draft: { name: 'draft', description: '', tags: [], data: 'relay-data', createdAt: 100, updatedAt: 100, revision: 1, logs: [] } } },
    drafts: { [rootNodeId]: 'draft text' },
    localFiles: [{ path: 'C:\\Users\\alice\\Documents\\personal.txt', name: 'personal.txt', openedAt: 100 }],
  }
}
describe('.unr 目标包导出与脱敏规范', () => {
  it('导出的包严格剥除隐私字段（对话历史、作答记录、阅读打卡）', () => {
    const store = createSampleStore()
    const pkg = sanitizeGoalForExport(store, 'g-calc-101')

    // Format and identifiers
    expect(pkg.format).toBe('unyra-goal')
    expect(pkg.version).toBe(1)
    expect(pkg.generator).toBe('Unyra')
    expect(pkg.goal.title).toBe('微积分导论')

    // Must never contain conversation history
    expect((pkg as any).conversations).toBeUndefined()
    expect((pkg as any).messages).toBeUndefined()
    expect((pkg as any).relay).toBeUndefined()
    expect((pkg as any).drafts).toBeUndefined()
    expect((pkg as any).localFiles).toBeUndefined()

    // Exams: attempts must be cleared
    expect(pkg.exams).toHaveLength(1)
    expect(pkg.exams![0].attempts).toEqual([])
    expect(pkg.exams![0].questions).toHaveLength(1)
    expect(pkg.exams![0].questions[0].stem).toContain('sin(x)/x')

    // Knowledge node: status resets to learning, lastStudiedAt cleared
    const root = pkg.nodes.find((n) => n.id === 'n-limits')!
    expect(root.status).toBe('learning')
    expect(root.lastStudiedAt).toBeUndefined()
    // Teaching body retained
    expect(root.docs.teaching).toContain('极限思想是一切微积分的基石')
    expect(root.superdocs).toHaveLength(1)
    expect(root.annotations).toHaveLength(1)

    // Canvas coordinates retained
    expect(pkg.structure?.positions['n-limits']).toEqual({ x: 100, y: 150, note: '核心' })
    expect(pkg.structure?.positions['ex-limits-1']).toEqual({ x: 500, y: 150 })
  })

  it('二进制序列化打包与解包完整 Round-trip', async () => {
    const store = createSampleStore()
    const bytes = await exportGoalToUnr(store, 'g-calc-101')

    // 5-byte header
    expect(bytes[0]).toBe(UNR_MAGIC[0])
    expect(bytes[1]).toBe(UNR_MAGIC[1])
    expect(bytes[2]).toBe(UNR_MAGIC[2])
    expect(bytes[3]).toBe(UNR_MAGIC[3])
    expect(bytes[4]).toBe(UNR_VERSION)

    // Unpack and restore
    const unpacked = await parseUnrPackage(bytes)
    expect(unpacked.format).toBe('unyra-goal')
    expect(unpacked.goal.id).toBe('g-calc-101')
    expect(unpacked.nodes).toHaveLength(2)
    expect(unpacked.edges).toHaveLength(1)
    expect(unpacked.outlines ?? []).toHaveLength(0)
    expect(unpacked.exams).toHaveLength(1)
    expect(unpacked.exams![0].attempts).toEqual([])
  })

  it('非 UNR 文件或版本不匹配时安全报错拒绝', async () => {
    // Corrupted file
    const invalidHeader = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04])
    await expect(parseUnrPackage(invalidHeader)).rejects.toThrow('file header signature does not match')

    // File too short
    const shortFile = new Uint8Array([0x55, 0x4e])
    await expect(parseUnrPackage(shortFile)).rejects.toThrow('corrupted or too short')

    // Unsupported version
    const wrongVersion = new Uint8Array([0x55, 0x4e, 0x52, 0x31, 0x09, 0x1f, 0x8b])
    await expect(parseUnrPackage(wrongVersion)).rejects.toThrow('Unsupported goal package format version: v9')
  })
})

describe('目标导入与 ID 重映射机制', () => {
  it('当导入已存在的相同目标时，自动进行全新 UUID 重映射与重名隔离', async () => {
    const store = createSampleStore()
    const bytes = await exportGoalToUnr(store, 'g-calc-101')
    const pkg = await parseUnrPackage(bytes)

    // g-calc-101 already exists in the original store
    const { store: nextStore, goal: importedGoal } = importGoalFromPackage(store, pkg)

    // Goal count goes from 1 to 2
    expect(nextStore.goals).toHaveLength(2)
    expect(importedGoal.id).not.toBe('g-calc-101') // A new UUID was assigned
    expect(importedGoal.title).toBe('微积分导论 (Imported)') // Title auto-deduplicated
    expect(nextStore.activeGoalId).toBe(importedGoal.id) // Auto-switched to the new goal

    // Root node id remapped and matched
    expect(importedGoal.rootNodeId).not.toBe('n-limits')
    const importedRootNode = nextStore.nodes[importedGoal.rootNodeId!]
    expect(importedRootNode).toBeDefined()
    expect(importedRootNode?.goalId).toBe(importedGoal.id)
    expect((importedRootNode?.data as { teaching?: string }).teaching).toContain('极限思想')

    // Relation edges update both endpoint ids correctly
    const importedEdges = nextStore.edges.filter((e) => e.from === importedGoal.rootNodeId)
    expect(importedEdges).toHaveLength(1)

    // Exam mounted to the new goal
    const importedExams = Object.values(nextStore.nodes).filter((n) => n.kind === 'exam' && n.goalId === importedGoal.id)
    expect(importedExams).toHaveLength(1)
    expect(importedExams[0].id).not.toBe(importedGoal.rootNodeId)
    expect((importedExams[0].data as { attempts?: unknown[] }).attempts).toEqual([])

    // Structure coordinates also use remapped keys
    const newStructure = nextStore.structure?.[importedGoal.id]
    expect(newStructure).toBeDefined()
    expect(newStructure?.positions[importedGoal.rootNodeId!]).toEqual({ x: 100, y: 150, note: '核心' })
    expect(newStructure?.positions[importedExams[0].id]).toEqual({ x: 500, y: 150 })
  })

  it('全新目标导入时完整融入 store 且不冲突', async () => {
    const store = emptyLearnStore()
    const sample = createSampleStore()
    const bytes = await exportGoalToUnr(sample, 'g-calc-101')
    const pkg = await parseUnrPackage(bytes)

    const { store: nextStore, goal } = importGoalFromPackage(store, pkg)
    expect(nextStore.goals).toHaveLength(1)
    expect(nextStore.activeGoalId).toBe(goal.id)
    expect(Object.keys(nextStore.nodes)).toHaveLength(4)
    expect(Object.values(nextStore.nodes).filter((n) => n.kind === 'exam')).toHaveLength(1)
  })
})







/**
 * Legacy workspace directories are retired: file chips resolve into the single goal files area.
 */
import { describe, expect, it } from 'vitest'
import { emptyLearnStore } from '../src/learn/store/empty'
import { fileChipUserRel } from '../src/learn/chipRef'
import type { LearnStore } from '../src/learn/types'
import type { NodeRecord } from '../src/learn/v4/types'

const makeNode = (id: string, patch: Partial<NodeRecord<'doc'>> = {}): NodeRecord<'doc'> => ({
  id, title: id, goalId: 'g1', kind: 'doc', createdAt: 0, updatedAt: 0,
  data: { teaching: id + ' 的正文', description: '', status: 'learning', annotationIds: [], origin: 'user' },
  ...patch,
})

const makeStore = (nodes: NodeRecord<'doc'>[], edges: LearnStore['edges'] = []): LearnStore => ({
  ...emptyLearnStore(),
  nodes: Object.fromEntries(nodes.map((n) => [n.id, n])),
  edges,
  goals: [{ id: 'g1', title: 'q', rootNodeId: nodes[0].id, question: 'q', createdAt: 0, updatedAt: 0 }],
  activeGoalId: 'g1',
  activeNodeId: nodes[0].id,
})
const NOW = 1_750_000_000_000

describe('file chip → 目标 files 文件区', () => {
  const root = makeNode('n1', { title: '微积分' })
  const child = makeNode('n2', { title: '极限' })
  const s = makeStore([root, child], [{ from: 'n1', to: 'n2', createdAt: NOW }])

  it('规范 goals/{goal}/files 路径原样通过；`workspace/` 前缀归到当前目标 files', () => {
    expect(fileChipUserRel(s, 'goals/g1/files/n2/报告.md')).toBe('goals/g1/files/n2/报告.md')
    expect(fileChipUserRel(s, 'workspace/demo/a.py')).toBe('goals/g1/files/demo/a.py')
    expect(fileChipUserRel(s, '@workspace/demo/a.py')).toBe('goals/g1/files/demo/a.py')
  })

  it('legacy goals/{goal}/workspaces/{folder} 映射进 files：节点目录被拍平，其余子目录保留', () => {
    expect(fileChipUserRel(s, 'goals/g1/workspaces/n2/报告.md')).toBe('goals/g1/files/报告.md')
    expect(fileChipUserRel(s, 'goals/g1/workspaces/n2/数据/实验.csv')).toBe('goals/g1/files/数据/实验.csv')
    expect(fileChipUserRel(s, 'goals/g1/workspaces/other/报告.md')).toBe('goals/g1/files/other/报告.md')
  })

  it('导师写的「节点路径 + 文件段」现查数据树，同样落到 files 文件区', () => {
    expect(fileChipUserRel(s, '极限/报告.md')).toBe('goals/g1/files/报告.md')
    expect(fileChipUserRel(s, '微积分/极限/报告.md')).toBe('goals/g1/files/报告.md')
    expect(fileChipUserRel(s, '#n2/报告.md')).toBe('goals/g1/files/报告.md')
    expect(fileChipUserRel(s, '极限/数据/实验.csv')).toBe('goals/g1/files/数据/实验.csv')
    expect(fileChipUserRel(s, '极限/workspace/报告.md')).toBe('goals/g1/files/报告.md')
  })

  it('第一段对不上任何节点 / 未知别名 → null：chip 必须自包含', () => {
    expect(fileChipUserRel(s, '报告.md')).toBeNull()
    expect(fileChipUserRel(s, '#nope/报告.md')).toBeNull()
    expect(fileChipUserRel(s, '@nope/报告.md')).toBeNull()
    expect(fileChipUserRel(s, '')).toBeNull()
  })
})
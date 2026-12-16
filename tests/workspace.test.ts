/**
 * Pure path functions for the workspace directory (learn/workspace).
 *
 * Three things are pinned:
 * 1. The node → `docs/<goal>/<node>/workspace` mapping shares one source with the docs
 *    tree (nodeLayout); the goal root node's workspace is `docs/<goal>/workspace`;
 * 2. Subpath joins report out-of-bounds segments as "invalid", without relying on the
 *    main process's resolveInside fallback;
 * 3. Validity check for new names and collision avoidance (sequence inserted before the
 *    extension).
 *
 * Renaming and moving the directory no longer has its own pure function: workspace lives
 * in ASSET_DIRS and shares the assetMoves / assetMoveItems set with static/images
 * (pinned in tests/persistCommit.test.ts).
 */
import { describe, expect, it } from 'vitest'
import { emptyLearnStore } from '../src/learn/store/empty'
import { wsChipUserRel } from '../src/learn/chipRef'
import { wsAllocateName, wsJoin, wsNameOk, wsRelOf } from '../src/learn/workspace'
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

describe('工作区目录的映射', () => {
  it('节点的工作区在它自己的目录里；游离节点回 null', () => {
    const root = makeNode('n1', { title: '微积分' })
    const child = makeNode('n2', { title: '极限' })
    const s = makeStore([root, child], [{ from: 'n1', to: 'n2', createdAt: NOW }])
    // The goal root node's workspace is docs/<goal>/workspace/
    expect(wsRelOf(s, 'n1')).toBe('goals/g1/workspaces/n1')
    expect(wsRelOf(s, 'n2')).toBe('goals/g1/workspaces/n2')
    expect(wsRelOf(s, 'ghost')).toBeNull()
  })

  it('wsJoin 挡掉空段、点、两点与斜杠', () => {
    expect(wsJoin('goals/g1/workspaces/n1', ['数据', '实验.csv'])).toBe('goals/g1/workspaces/n1/数据/实验.csv')
    expect(wsJoin('goals/g1/workspaces/n1', ['..'])).toBeNull()
    expect(wsJoin('goals/g1/workspaces/n1', ['.'])).toBeNull()
    expect(wsJoin('goals/g1/workspaces/n1', [''])).toBeNull()
    expect(wsJoin('goals/g1/workspaces/n1', ['a/b'])).toBeNull()
    expect(wsJoin('goals/g1/workspaces/n1', ['a\\b'])).toBeNull()
  })

  it('wsNameOk 挡掉空名、点、两点与斜杠；普通名字放行', () => {
    expect(wsNameOk('新建目录')).toBe(true)
    expect(wsNameOk('要点.md')).toBe(true)
    expect(wsNameOk('')).toBe(false)
    expect(wsNameOk('  ')).toBe(false)
    expect(wsNameOk('.')).toBe(false)
    expect(wsNameOk('..')).toBe(false)
    expect(wsNameOk('a/b')).toBe(false)
    expect(wsNameOk('a\\b')).toBe(false)
  })

  it('wsAllocateName 避开撞名：序号插在后缀前，无后缀直接加', () => {
    expect(wsAllocateName('新建目录', new Set())).toBe('新建目录')
    expect(wsAllocateName('新建文件.md', new Set(['新建文件.md']))).toBe('新建文件 2.md')
    expect(wsAllocateName('新建文件.md', new Set(['新建文件.md', '新建文件 2.md']))).toBe('新建文件 3.md')
    expect(wsAllocateName('新建目录', new Set(['新建目录', '新建目录 2']))).toBe('新建目录 3')
  })
})

describe('ws chip 的定位（learn/chipRef 的两种写法）', () => {
  /** In a real store the key is the normalized title (graph's normalizeKey); the fixture aligns with this */
  const root = makeNode('n1', { title: '微积分' })
  const child = makeNode('n2', { title: '极限' })
  const s = makeStore([root, child], [{ from: 'n1', to: 'n2', createdAt: NOW }])

  it('宿主拖出来的磁盘路径（docs/ 开头）原样通过', () => {
    expect(wsChipUserRel(s, 'goals/g1/workspaces/n2/报告.md')).toBe('goals/g1/workspaces/n2/报告.md')
    expect(wsChipUserRel(s, '.\\goals/g1/workspaces/n2/报告.md')).toBe('goals/g1/workspaces/n2/报告.md')
  })

  it('导师写的「节点路径 + 文件段」现查数据树（workspace api 回执的口径）', () => {
    expect(wsChipUserRel(s, '极限/报告.md')).toBe('goals/g1/workspaces/n2/报告.md')
    // The goal-root-title prefix and the #id form both reach the same place
    expect(wsChipUserRel(s, '微积分/极限/报告.md')).toBe('goals/g1/workspaces/n2/报告.md')
    expect(wsChipUserRel(s, '#n2/报告.md')).toBe('goals/g1/workspaces/n2/报告.md')
    // The file segment may contain real subdirectories; the directory itself (no file segment) also resolves
    expect(wsChipUserRel(s, '极限/数据/实验.csv')).toBe('goals/g1/workspaces/n2/数据/实验.csv')
    expect(wsChipUserRel(s, '极限')).toBe('goals/g1/workspaces/n2')
  })

  it('「节点/workspace/文件」把工作区目录写全的格式也认：workspace 段与目录本身重复，只吃一段', () => {
    expect(wsChipUserRel(s, '极限/workspace/报告.md')).toBe('goals/g1/workspaces/n2/报告.md')
    expect(wsChipUserRel(s, '微积分/workspace/数据/实验.csv')).toBe('goals/g1/workspaces/n1/数据/实验.csv')
    expect(wsChipUserRel(s, '#n2/workspace/报告.md')).toBe('goals/g1/workspaces/n2/报告.md')
    // When workspace is nested another layer inside workspace, writing two levels still reaches it
    expect(wsChipUserRel(s, '极限/workspace/workspace/x.md')).toBe('goals/g1/workspaces/n2/workspace/x.md')
  })

  it('第一段对不上任何节点 → null：没有「当前节点」可锚，chip 必须自包含', () => {
    expect(wsChipUserRel(s, '报告.md')).toBeNull()
    expect(wsChipUserRel(s, '#nope/报告.md')).toBeNull()
    expect(wsChipUserRel(s, '')).toBeNull()
  })
})



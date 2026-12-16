import { describe, expect, it } from 'vitest'
import {
  canonicalFileUrl,
  canonicalProjectPath,
  fileNameFromPath,
  parseAlias,
  resolveAliasUserRel,
  resolveFileUrlRef,
} from '../src/learn/pathAliases'
import { createNodeInStore, updateNodeInStore } from '../src/learn/v4/storeOps'
import { docNode, goalRecord, makeV4Store } from './v4/storeFixture'
import type { NodeRecord } from '../src/learn/v4/types'
describe('节点路径相对别名', () => {
  it('旧写法归一：files/、workspace/、裸文件名都变成 @ 别名，绝对路径保持', () => {
    expect(canonicalFileUrl('files/a.pdf')).toBe('@files/a.pdf')
    expect(canonicalFileUrl('workspace/demo/a.py')).toBe('@workspace/demo/a.py')
    expect(canonicalFileUrl('a.pdf')).toBe('@files/a.pdf')
    expect(canonicalFileUrl('C:\\Users\\me\\a.pdf')).toBe('C:/Users/me/a.pdf')
    expect(canonicalProjectPath('workspace/demo')).toBe('@workspace/demo')
    expect(canonicalProjectPath('docs/demo')).toBe('docs/demo')
  })

  it('@workspace 锚到声明节点自己的工作区，@files 锚到目标文件区', () => {
    expect(resolveAliasUserRel('@workspace/a.py', { goalId: 'g1', nodeId: 'n1' })).toBe(
      'goals/g1/workspaces/n1/a.py',
    )
    expect(resolveAliasUserRel('@files/a.pdf', { goalId: 'g1', nodeId: 'n1' })).toBe(
      'goals/g1/files/a.pdf',
    )
    expect(resolveAliasUserRel('@workspace/a.py', { goalId: 'g1', nodeId: null })).toBeNull()
    expect(resolveAliasUserRel('@workspace/a.py', { goalId: 'g1', nodeId: 'o:d1' })).toBe(
      'goals/g1/workspaces/o%3ad1/a.py',
    )
    expect(resolveAliasUserRel('@nope/a.py', { goalId: 'g1' })).toBeNull()
  })

  it('文件 URL 解析成相对当前用户的磁盘路径；未知别名不冒充文件路径', () => {
    expect(resolveFileUrlRef('@files/a.pdf', { goalId: 'g1' })).toEqual({
      kind: 'userRel',
      path: 'goals/g1/files/a.pdf',
    })
    expect(resolveFileUrlRef('@bad/a.pdf', { goalId: 'g1' })).toBeNull()
    expect(fileNameFromPath('@workspace/demo/report.md')).toBe('report.md')
    expect(parseAlias('@files')).toEqual({ alias: 'files', rest: '' })
  })

  it('文件节点：显式 @ 路径只允许内置别名；手动卡填路径不会自动绑定，标题打开后才置 pathBound', () => {
    const base = makeV4Store([docNode('root', '根', 'g1')], [goalRecord('g1', '目标', 'root')])
    const bad = createNodeInStore(base, {
      kind: 'file',
      title: '坏路径',
      goalId: 'g1',
      data: { fileKind: 'local', url: '@nope/a.pdf' },
    })
    expect(bad.ok).toBe(false)

    const made = createNodeInStore(base, {
      kind: 'file',
      title: '手动卡',
      goalId: 'g1',
      data: { fileKind: 'local', url: '@files/a.pdf', manualPath: true, pathBound: false },
    })
    expect(made.ok).toBe(true)
    if (!made.ok) return
    const node = made.store.nodes[made.node.id]
    expect(node.kind).toBe('file')
    expect(node.data).toMatchObject({ url: '@files/a.pdf', manualPath: true })
    expect(node.data).not.toHaveProperty('pathBound')

    const bound = updateNodeInStore(made.store, made.node.id, { data: { pathBound: true } })
    expect(bound.ok).toBe(true)
    if (!bound.ok) return
    const boundNode = bound.store.nodes[made.node.id] as NodeRecord<'file'>
    expect(boundNode.kind).toBe('file')
    expect(boundNode.data.pathBound).toBe(true)
  })

  it('目录节点：别名路径存成 @ 相对声明，未知别名拒绝', () => {
    const base = makeV4Store([docNode('root', '根', 'g1')], [goalRecord('g1', '目标', 'root')])
    const made = createNodeInStore(base, {
      kind: 'directory',
      title: '目录',
      goalId: 'g1',
      data: { path: '@workspace/demo' },
    })
    expect(made.ok).toBe(true)
    if (!made.ok) return
    expect(made.store.nodes[made.node.id].data).toMatchObject({ path: '@workspace/demo', pathKind: 'relative' })
    const bad = createNodeInStore(base, {
      kind: 'directory',
      title: '坏目录',
      goalId: 'g1',
      data: { path: '@nope/demo' },
    })
    expect(bad.ok).toBe(false)
    // Legacy docs bare relative paths are kept; they must not be forced into @goal
    expect(canonicalProjectPath('代码练习')).toBe('代码练习')
  })
})

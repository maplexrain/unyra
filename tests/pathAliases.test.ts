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
  it('旧写法归一：files/、legacy workspace/、裸文件名都变成 @files，绝对路径保持', () => {
    expect(canonicalFileUrl('files/a.pdf')).toBe('@files/a.pdf')
    expect(canonicalFileUrl('workspace/demo/a.py')).toBe('@files/demo/a.py')
    expect(canonicalFileUrl('@workspace/demo/a.py')).toBe('@files/demo/a.py')
    expect(canonicalFileUrl('@workspaces/demo/a.py')).toBe('@files/demo/a.py')
    expect(canonicalFileUrl('a.pdf')).toBe('@files/a.pdf')
    expect(canonicalFileUrl('C:\\Users\\me\\a.pdf')).toBe('C:/Users/me/a.pdf')
    expect(canonicalProjectPath('workspace/demo')).toBe('@files/demo')
    expect(canonicalProjectPath('docs/demo')).toBe('docs/demo')
  })

  it('@workspace/@workspaces 是已退役别名，统一归到 @files 目标文件区', () => {
    expect(resolveAliasUserRel('@workspace/a.py', { goalId: 'g1' })).toBe('goals/g1/files/a.py')
    expect(resolveAliasUserRel('@workspaces/a.py', { goalId: 'g1' })).toBe('goals/g1/files/a.py')
    expect(resolveAliasUserRel('@files/a.pdf', { goalId: 'g1' })).toBe('goals/g1/files/a.pdf')
    expect(resolveAliasUserRel('@docs/doc-1', { goalId: 'g1' })).toBe('goals/g1/nodes/doc-1.json')
    expect(resolveAliasUserRel('@docs/o:d1', { goalId: 'g1' })).toBe('goals/g1/nodes/o%3ad1.json')
    expect(resolveAliasUserRel('@docs/doc-1.json', { goalId: 'g1' })).toBe('goals/g1/nodes/doc-1.json')
    expect(resolveAliasUserRel('@goal/notes/a.md', { goalId: 'g1' })).toBe('goals/g1/notes/a.md')
    expect(resolveAliasUserRel('@docs/doc-1', { goalId: null })).toBeNull()
    expect(resolveAliasUserRel('@workspace/a.py', { goalId: null })).toBeNull()
    expect(resolveAliasUserRel('@nope/a.py', { goalId: 'g1' })).toBeNull()
  })

  it('文件 URL 解析成相对当前用户的磁盘路径；未知别名不冒充文件路径', () => {
    expect(resolveFileUrlRef('@files/a.pdf', { goalId: 'g1' })).toEqual({
      kind: 'userRel',
      path: 'goals/g1/files/a.pdf',
    })
    expect(resolveFileUrlRef('@workspace/a.pdf', { goalId: 'g1' })).toEqual({
      kind: 'userRel',
      path: 'goals/g1/files/a.pdf',
    })
    expect(resolveFileUrlRef('@docs/doc-1', { goalId: 'g1' })).toEqual({
      kind: 'userRel',
      path: 'goals/g1/nodes/doc-1.json',
    })
    expect(resolveFileUrlRef('@bad/a.pdf', { goalId: 'g1' })).toBeNull()
    expect(fileNameFromPath('@workspace/demo/report.md')).toBe('report.md')
    expect(parseAlias('@files')).toEqual({ alias: 'files', rest: '' })
    expect(parseAlias('@docs/doc-1')).toEqual({ alias: 'docs', rest: 'doc-1' })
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
    expect(made.store.nodes[made.node.id].data).toMatchObject({ path: '@files/demo', pathKind: 'relative' })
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
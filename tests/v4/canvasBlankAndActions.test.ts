/**
 * 画布空白卡与卡片动作的防回归：
 * 1. 9 种节点都能从画布以「无内容」创建，且能正常派生卡片；
 * 2. 显式提交坏内容仍被类型校验拦截；
 * 3. 直连 / 文档→大纲→节点 两跳都能追溯上游文档，卡片按钮不再拿大纲当宿主。
 */

import { describe, expect, it } from 'vitest'
import { ALL_NODE_KINDS } from '../../src/learn/v4/registry'
import { canvasNodeOps } from '../../src/components/learn/workspace/canvasNodeOps'
import { createNodeInStore, linkNodesInStore, updateNodeInStore } from '../../src/learn/v4/storeOps'
import { findUpstreamDoc } from '../../src/learn/v4/selectors'
import { deriveCanvas } from '../../src/components/learn/structure/structureView/derive'
import { SUPERDOC_MAX_CHARS } from '../../src/learn/v4/kinds/superdoc'
import { docNode, goalRecord, makeV4Store } from './storeFixture'

function storeWithDoc() {
  return makeV4Store([docNode('d1', '根文档')], [goalRecord('g1', '目标', 'd1')])
}

function addBlank(store: ReturnType<typeof storeWithDoc>, kind: (typeof ALL_NODE_KINDS)[number], id: string) {
  const res = createNodeInStore(store, { kind, title: `空白-${kind}`, goalId: 'g1', id })
  if (!res.ok) throw new Error(`空白创建 ${kind} 失败：${res.error}`)
  return res.store
}

describe('画布空白卡：9 种节点都能建', () => {
  it('canvasNodeOps 空白创建全部成功，deriveCanvas 每张都出卡', () => {
    let store = storeWithDoc()
    const channel = canvasNodeOps({ getLatest: () => store, set: (s) => (store = s) })
    const ids: string[] = []
    for (const kind of ALL_NODE_KINDS) {
      const r = channel.create(kind, null, { title: `空白-${kind}` })
      if ('error' in r) throw new Error(`画布创建 ${kind} 失败：${r.error}`)
      ids.push(r.uuid)
    }
    const view = deriveCanvas(store, 'g1', undefined)
    for (const id of ids) expect(view.cards.some((c) => c.uuid === id), `卡片缺失：${id}`).toBe(true)
  })

  it('createNodeInStore 省略 data 时，exam/superdoc/file/project 落出合法空壳', () => {
    let store = storeWithDoc()
    for (const kind of ['exam', 'superdoc', 'file', 'project'] as const) store = addBlank(store, kind, `k-${kind}`)
    expect(store.nodes['k-exam'].data).toMatchObject({ questions: [], attempts: [] })
    expect(store.nodes['k-superdoc'].data).toEqual({ html: '' })
    expect(store.nodes['k-file'].data).toMatchObject({ fileKind: 'web', url: '' })
    expect(store.nodes['k-project'].data).toMatchObject({ path: '', pathKind: 'relative' })
  })
})

describe('显式提交内容：坏数据仍拦截', () => {
  it('创建时显式传空内容字段同样拒建（Agent 路径）', () => {
    const base = storeWithDoc()
    expect(createNodeInStore(base, { kind: 'exam', title: 'x', goalId: 'g1', data: { questions: [] } }).ok).toBe(false)
    expect(createNodeInStore(base, { kind: 'superdoc', title: 'x', goalId: 'g1', data: { html: ' ' } }).ok).toBe(false)
    expect(createNodeInStore(base, { kind: 'file', title: 'x', goalId: 'g1', data: { url: '' } }).ok).toBe(false)
    expect(createNodeInStore(base, { kind: 'project', title: 'x', goalId: 'g1', data: { path: '' } }).ok).toBe(false)
  })

  it('exam 的空 questions / 坏题型拒存', () => {
    const store = addBlank(storeWithDoc(), 'exam', 'e1')
    expect(updateNodeInStore(store, 'e1', { data: { questions: [] } }).ok).toBe(false)
    expect(updateNodeInStore(store, 'e1', { data: { questions: [{ type: 'nope', stem: 'x' }] } }).ok).toBe(false)
  })

  it('superdoc 的显式空 html / 超长 html 拒存', () => {
    const store = addBlank(storeWithDoc(), 'superdoc', 's1')
    expect(updateNodeInStore(store, 's1', { data: { html: '   ' } }).ok).toBe(false)
    expect(updateNodeInStore(store, 's1', { data: { html: 'x'.repeat(SUPERDOC_MAX_CHARS + 1) } }).ok).toBe(false)
  })

  it('file 的显式空 url / 非 http 协议拒存', () => {
    const store = addBlank(storeWithDoc(), 'file', 'f1')
    expect(updateNodeInStore(store, 'f1', { data: { url: '' } }).ok).toBe(false)
    expect(updateNodeInStore(store, 'f1', { data: { fileKind: 'web', url: 'ftp://a' } }).ok).toBe(false)
  })

  it('project 的显式空 path 拒存，但空白卡仍可只改标题', () => {
    const store = addBlank(storeWithDoc(), 'project', 'p1')
    expect(updateNodeInStore(store, 'p1', { data: { path: '' } }).ok).toBe(false)
    expect(updateNodeInStore(store, 'p1', { title: '改个名' }).ok).toBe(true)
  })

  it('doc 的损坏 latex 与 classroom 的坏课件拒存', () => {
    const withDoc = addBlank(storeWithDoc(), 'doc', 'd2')
    expect(updateNodeInStore(withDoc, 'd2', { data: { teaching: '正文\u0007' } }).ok).toBe(false)
    const withClass = addBlank(storeWithDoc(), 'classroom', 'c1')
    expect(updateNodeInStore(withClass, 'c1', { data: { course: { courseId: 'c', title: 't', scenes: [] } } }).ok).toBe(false)
  })
})

describe('卡片动作的关联文档查找', () => {
  it('课堂直连文档：找到上游文档', () => {
    let store = storeWithDoc()
    store = addBlank(store, 'classroom', 'c-direct')
    const linked = linkNodesInStore(store, 'd1', 'c-direct')
    if (!linked.ok) throw new Error(linked.error)
    expect(findUpstreamDoc(linked.store, 'c-direct')?.id).toBe('d1')
  })

  it('课堂经大纲两跳：仍追到文档，不把大纲当宿主', () => {
    let store = storeWithDoc()
    store = addBlank(store, 'outline', 'o1')
    store = addBlank(store, 'classroom', 'c-two')
    const one = linkNodesInStore(store, 'd1', 'o1')
    if (!one.ok) throw new Error(one.error)
    const two = linkNodesInStore(one.store, 'o1', 'c-two')
    if (!two.ok) throw new Error(two.error)
    expect(findUpstreamDoc(two.store, 'c-two')?.id).toBe('d1')
  })

  it('试卷 / 超级文档经大纲也能连上并追到文档', () => {
    let store = storeWithDoc()
    store = addBlank(store, 'outline', 'o2')
    store = addBlank(store, 'exam', 'e2')
    store = addBlank(store, 'superdoc', 's2')
    const one = linkNodesInStore(store, 'd1', 'o2')
    if (!one.ok) throw new Error(one.error)
    const exam = linkNodesInStore(one.store, 'o2', 'e2')
    if (!exam.ok) throw new Error(exam.error)
    const sdoc = linkNodesInStore(exam.store, 'o2', 's2')
    if (!sdoc.ok) throw new Error(sdoc.error)
    expect(findUpstreamDoc(sdoc.store, 'e2')?.id).toBe('d1')
    expect(findUpstreamDoc(sdoc.store, 's2')?.id).toBe('d1')
  })
})

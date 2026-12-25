// External file tab → local file node: see learn/fileNode and the tab right-click "Create node"
import { describe, expect, it } from 'vitest'
import { makeFileNodeFromPath } from '../src/learn/fileNode'
import { fileNodeForLocalPath, localPathOfFileNode } from '../src/learn/fileNodeCopy'
import { goalFilesDir } from '../src/learn/v4/fileOps'
import { annotationsOfNode } from '../src/learn/knowledgeAnnotations'
import type { LearnStore } from '../src/learn/types'
import type { NodeRecord } from '../src/learn/v4/types'
import { docNode, goalRecord, makeV4Store } from './v4/storeFixture'

function storeWith(opts: { activeGoalId?: string | null } = {}): LearnStore {
  const base = makeV4Store([docNode('root', '根', 'g1')], [goalRecord('g1', '目标', 'root')])
  return { ...base, activeGoalId: opts.activeGoalId === undefined ? 'g1' : opts.activeGoalId }
}

const fileNodes = (store: LearnStore) => Object.values(store.nodes).filter((n) => n.kind === 'file')

describe('外部文件页签 → 本地文件节点', () => {
  it('目标 files 目录与 V4 落盘一致：goals/{goalId}/files，不是 docs/{标题}/files', () => {
    const store = storeWith()
    expect(goalFilesDir(store, 'g1')).toBe('goals/g1/files')
  })

  it('建一张 local 文件卡，挂在目标根节点下，url 指向目标 files/ 里的副本', () => {
    const store = storeWith()
    const r = makeFileNodeFromPath(store, {
      path: 'C:\\Users\\me\\Desktop\\真题.pdf',
      storedUrl: '@files/真题.pdf',
      title: '真题',
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return

    expect(r.created).toBe(true)
    expect(r.goalId).toBe('g1')
    const node = r.store.nodes[r.nodeId]
    expect(node.kind).toBe('file')
    expect(node.goalId).toBe('g1')
    expect(node.title).toBe('真题')
    expect(node.data).toMatchObject({
      fileKind: 'local',
      url: '@files/真题.pdf',
      sourcePath: 'C:\\Users\\me\\Desktop\\真题.pdf',
    })
    expect(r.store.edges.some((e) => e.from === 'root' && e.to === r.nodeId)).toBe(true)
  })

  it('没给标题时用原文件名', () => {
    const store = storeWith()
    const r = makeFileNodeFromPath(store, {
      path: 'C:\\Users\\me\\资料\\笔记.md',
      storedUrl: '@files/笔记.md',
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.store.nodes[r.nodeId].title).toBe('笔记.md')
  })

  it('同一源文件再点一次复用原卡（斜杠方向不同也认同一份）', () => {
    const store = storeWith()
    const first = makeFileNodeFromPath(store, {
      path: 'C:\\Users\\me\\a.pdf',
      storedUrl: '@files/a.pdf',
      title: 'A',
    })
    expect(first.ok).toBe(true)
    if (!first.ok) return

    const again = makeFileNodeFromPath(first.store, {
      path: 'C:/Users/me/a.pdf',
      storedUrl: '@files/a.pdf',
      title: 'A',
    })
    expect(again.ok).toBe(true)
    if (!again.ok) return
    expect(again.created).toBe(false)
    expect(again.nodeId).toBe(first.nodeId)
    expect(again.store).toBe(first.store)
    expect(fileNodes(again.store)).toHaveLength(1)
  })

  it('建卡时把未绑定期间的标注与 OCR 缓存一起迁进节点', () => {
    const store = storeWith()
    const r = makeFileNodeFromPath(store, {
      path: 'C:\\Users\\me\\a.pdf',
      storedUrl: '@files/a.pdf',
      title: 'A',
      annotations: [
        { id: 'm1', term: '标记段', body: '', kind: 'note', pageNum: 2, rects: [{ left: 1, top: 2, width: 3, height: 4 }] },
      ],
      ocrCache: {
        version: 1,
        pages: { '2': { lines: [{ text: '识别行', bbox: { x: 0, y: 0, width: 0.5, height: 0.05 } }], isScanned: true, createdAt: 1 } },
      },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.store.nodes[r.nodeId].data).toMatchObject({
      annotationIds: ['m1'],
      ocrCache: { version: 1, pages: { '2': expect.objectContaining({ isScanned: true }) } },
    })
    expect(annotationsOfNode(r.store, r.nodeId)).toEqual([
      expect.objectContaining({ id: 'm1', term: '标记段', pageNum: 2 }),
    ])
  })

  it('显式 goalId 优先于 activeGoalId：复制期间切了目标也不会把卡挂错', () => {
    const store = storeWith({ activeGoalId: null })
    const r = makeFileNodeFromPath(store, {
      path: 'C:\\Users\\me\\a.pdf',
      storedUrl: '@files/a.pdf',
      title: 'A',
      goalId: 'g1',
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.store.nodes[r.nodeId].goalId).toBe('g1')
  })

  it('本地路径能认回文件卡：从资源管理器 / 原文件路径打开都不丢节点身份', () => {
    const store = storeWith()
    const r = makeFileNodeFromPath(store, {
      path: 'C:\\Users\\me\\a.pdf',
      storedUrl: '@files/a.pdf',
      title: 'A',
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(fileNodeForLocalPath(r.store, '@files/a.pdf')?.id).toBe(r.nodeId)
    expect(fileNodeForLocalPath(r.store, 'C:/Users/me/a.pdf')?.id).toBe(r.nodeId)
    const node = r.store.nodes[r.nodeId] as NodeRecord<'file'>
    const abs = localPathOfFileNode(r.store, node)
    expect(abs).toBeTruthy()
    expect(fileNodeForLocalPath(r.store, abs!)?.id).toBe(r.nodeId)
  })

  it('没有目标、没有路径或没有副本地址：拒绝并说清原因', () => {
    const noGoal = makeFileNodeFromPath(storeWith({ activeGoalId: null }), {
      path: 'C:\\a.pdf',
      storedUrl: '@files/a.pdf',
      title: 'A',
    })
    expect(noGoal.ok).toBe(false)
    if (!noGoal.ok) expect(noGoal.error).toContain('learning goal')

    const blank = makeFileNodeFromPath(storeWith(), { path: '  ', storedUrl: '@files/a.pdf', title: 'A' })
    expect(blank.ok).toBe(false)
    if (!blank.ok) expect(blank.error).toContain('open file')

    const noCopy = makeFileNodeFromPath(storeWith(), { path: 'C:\\a.pdf', storedUrl: '', title: 'A' })
    expect(noCopy.ok).toBe(false)
    if (!noCopy.ok) expect(noCopy.error).toContain('copied')
  })
})

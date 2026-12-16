/**
 * Unit cases for explorer tab reveal (the pure-computation part of explorer/reveal).
 *
 * Pinned down the "tab → target row + expand along the way" mapping: docs / notes / exam copies in
 * the tree carry the whole ancestor chain and the directory to open; web tabs match favorites
 * (group given too); local files match workspace first (reverse-lookup the owner node), then
 * favorites, then the local file list — if none matches, no reveal. Reveal signatures are a
 * separate group: web navigation changes the url but not the key, the signature must not follow the
 * navigation.
 */
import { describe, expect, it } from 'vitest'

import type { FavoriteItem, LearnStore, LocalFile } from '../src/learn/types'
import { revealOfTab, revealSigOf } from '../src/components/learn/explorer/reveal'
import { wsRevealOfAbs } from '../src/learn/workspace'
import { docNode, goalRecord, makeV4Store, noteNode } from './v4/storeFixture'

const at = 1700000000000

/** Root n1 ← child n2 ← note / exam */
function storeWith(favorites: FavoriteItem[] = [], localFiles: LocalFile[] = []): LearnStore {
  return {
    ...makeV4Store(
      [
        docNode('n1', '节点n1'),
        docNode('n2', '节点n2'),
        noteNode('note-n2', '错题本', ''),
        { id: 'e1', goalId: 'g1', kind: 'exam', title: '小考', createdAt: at, updatedAt: at, data: { examKind: 'quiz', level: 'easy', minutes: 0, questions: [], attempts: [{ id: 'a1', startedAt: at, status: 'submitted' as const, answers: [], inputs: [], dwell: {}, blurs: [], forceSubmit: false }] } },
      ],
      [goalRecord('g1', '微积分？', 'n1')],
    ),
    edges: [
      { from: 'n1', to: 'n2', createdAt: at },
      { from: 'n2', to: 'note-n2', createdAt: at },
      { from: 'n2', to: 'e1', createdAt: at },
    ],
    favorites,
    localFiles,
  }
}
describe('页签 → 定位请求', () => {
  it('树里的文档带整条祖先链', () => {
    const store = storeWith()
    const teach = revealOfTab({ kind: 'teach', nodeId: 'n2' }, store, null)
    expect(teach).not.toBeNull()
    expect(teach!.keys).toEqual(['row:doc:teach:n2'])
    expect(teach!.nodes).toEqual(['n1', 'n2'])
    expect(teach!.docs).toEqual([])
    expect(teach!.section).toBe('nodes')
  })

  it('试卷副本给出要展开的那份试卷', () => {
    const req = revealOfTab({ kind: 'exam', nodeId: 'e1', attemptId: 'a1' }, storeWith(), null)
    expect(req!.keys).toEqual(['row:doc:attempt:n2:e1:a1'])
    expect(req!.exams).toEqual([{ nodeId: 'n2', examId: 'e1' }])
    expect(req!.docs).toEqual(['n2'])
  })

  it('网页认收藏：分组一并给出；没收藏过 / 起始页不定位', () => {
    const store = storeWith([{ kind: 'web', url: 'https://a.dev', at, group: '文档' } as FavoriteItem])
    const hit = revealOfTab({ kind: 'web', url: 'https://a.dev', key: 'k1' }, store, null)
    expect(hit!.keys).toEqual(['row:fav:u:https://a.dev'])
    expect(hit!.favGroup).toBe('文档')
    expect(hit!.section).toBe('favorites')
    expect(hit!.nodes).toEqual([])

    expect(revealOfTab({ kind: 'web', url: 'https://none.dev', key: 'k2' }, store, null)).toBeNull()
    expect(revealOfTab({ kind: 'web', url: '', key: 'k3' }, store, null)).toBeNull()
  })

  it('本地文件先认工作区（反查属主节点），再认收藏，最后认本地文件列表', () => {
    const prefix = '/data/users/u1'
    const wsAbs = prefix + '/goals/g1/workspaces/n1/sub/notes.md'
    const ws = revealOfTab({ kind: 'local', path: wsAbs }, storeWith(), prefix)
    expect(ws!.keys).toEqual(['row:ws:goals/g1/workspaces/n1/sub/notes.md'])
    // Workspace files live under a node: owner is n1, the chain carries the root
    expect(ws!.nodes).toEqual(['n1'])
    expect(ws!.section).toBe('nodes')

    const favStore = storeWith([{ kind: 'local', path: 'C:\\下载\\x.md', at } as FavoriteItem])
    const fav = revealOfTab({ kind: 'local', path: 'C:\\下载\\x.md' }, favStore, prefix)
    expect(fav!.keys).toEqual(['row:fav:l:C:\\下载\\x.md'])
    expect(fav!.section).toBe('favorites')

    const localStore = storeWith([], [{ path: 'D:\\资料\\y.md', name: 'y.md' } as LocalFile])
    const local = revealOfTab({ kind: 'local', path: 'D:\\资料\\y.md' }, localStore, prefix)
    expect(local!.keys).toEqual(['row:local:D:\\资料\\y.md'])
    expect(local!.section).toBe('local')

    expect(revealOfTab({ kind: 'local', path: 'E:\\哪里都不在\\z.md' }, storeWith(), prefix)).toBeNull()
  })

  it('定位签名：网页导航换 url 不换 key，签名不跟着跑', () => {
    expect(revealSigOf({ kind: 'web', url: 'https://a.dev', key: 'k1' })).toBe('web:k1')
    expect(revealSigOf({ kind: 'web', url: 'https://a.dev/next', key: 'k1' })).toBe('web:k1')
    expect(revealSigOf({ kind: 'teach', nodeId: 'n1' })).toBe(JSON.stringify({ kind: 'teach', nodeId: 'n1' }))
  })
})

describe('工作区反查（wsRevealOfAbs）', () => {
  const store = storeWith()
  const prefix = '/data/users/u1'

  it('剥掉用户前缀后按 docs 布局认属主；根节点目录就是 docs/<目标>/workspace', () => {
    expect(wsRevealOfAbs(store, prefix + '/goals/g1/workspaces/n1/a.md', prefix)).toEqual({
      nodeId: 'n1',
      rel: 'goals/g1/workspaces/n1/a.md',
    })
  })

  it('不在用户目录里 / 不在任何工作区里 / 没有前缀，都回 null', () => {
    expect(wsRevealOfAbs(store, '/other/place/a.md', prefix)).toBeNull()
    expect(wsRevealOfAbs(store, prefix + '/docs/节点n1/teaching.md', prefix)).toBeNull()
    expect(wsRevealOfAbs(store, prefix + '/goals/g1/workspaces/n1/a.md', null)).toBeNull()
  })

  it('Windows 反斜杠路径先归一成斜杠再比', () => {
    expect(wsRevealOfAbs(store, '\\\\?\\C:' + prefix.replace(/\//g, '\\') + '\\docs\\节点n1\\workspace\\a.md', prefix)).toBeNull()
    expect(wsRevealOfAbs(store, prefix.replace(/\//g, '\\') + '\\goals\\g1\\workspaces\\n1\\a.md', prefix)).toEqual({
      nodeId: 'n1',
      rel: 'goals/g1/workspaces/n1/a.md',
    })
  })

  it('真实形状：反斜杠数据根 + 斜杠拼接的后半段（userAbsPath 的混血路径），两边都归一再比', () => {
    // Real shape of userAbsPrefix on Windows: cachedRoot is a backslash path, join uses slashes
    const winPrefix = 'C:\\Users\\me\\AppData\\Roaming\\unyra/users/u1'
    const winAbsAllBack = 'C:\\Users\\me\\AppData\\Roaming\\unyra\\users\\u1\\goals\\g1\\workspaces\\n1\\a.md'
    expect(wsRevealOfAbs(store, winAbsAllBack, winPrefix)).toEqual({ nodeId: 'n1', rel: 'goals/g1/workspaces/n1/a.md' })
    // The tab stores the raw output of userAbsPath (root backslashes, tail slashes) — must be recognizable too
    const winAbsMixed = 'C:\\Users\\me\\AppData\\Roaming\\unyra/users/u1/goals/g1/workspaces/n1/a.md'
    const reveal = revealOfTab({ kind: 'local', path: winAbsMixed }, store, winPrefix)
    expect(reveal!.keys).toEqual(['row:ws:goals/g1/workspaces/n1/a.md'])
    expect(reveal!.nodes).toEqual(['n1'])
  })
})



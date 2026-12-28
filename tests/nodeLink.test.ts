// @vitest-environment happy-dom
/**
 * Node link protocol (see src/lib/nodeLink).
 *
 * Two things are pinned down: the new scheme recognizes only `unyra:nodes/<nodeId>` (optional `#L12@source-sentence`),
 * and the old `moji:doc` / `moji:node` schemes no longer enter parsing — the latter once treated `#uuid/teaching`
 * as a "line anchor at the current position", so clicking a chapter link landed on the current node instead.
 */
import { describe, expect, it } from 'vitest'

import {
  NODE_LINK_SCHEME,
  learnLinksInMarkdown,
  nodeIdFromHref,
  nodeLinkHref,
  nodeLinkMarkdown,
  parseNodeHref,
  replaceTermWithLink,
  setNodeLinkHandler,
  tryNodeLinkFromEvent,
} from '../src/lib/nodeLink'
import { migrateLegacyNodeLinksInStore, migrateLegacyNodeLinksText } from '../src/lib/migration/legacyNodeLinks'
import type { LearnStore } from '../src/learn/types'
import type { NodeRecord } from '../src/learn/v4/types'

describe('unyra:nodes 节点链接', () => {  it('生成的是 unyra:nodes/<节点 id>', () => {
    expect(NODE_LINK_SCHEME).toBe('unyra:nodes/')
    expect(nodeLinkHref('5e1b9f07-3655-4d7a-be82-28e9578cd4d2')).toBe(
      'unyra:nodes/5e1b9f07-3655-4d7a-be82-28e9578cd4d2',
    )
    expect(nodeLinkMarkdown('第一章 函数与极限', 'abc')).toBe('[第一章 函数与极限](unyra:nodes/abc)')
  })

  it('解析节点 id，并容忍一条写坏了的百分号编码', () => {
    expect(parseNodeHref('unyra:nodes/abc')).toEqual({ nodeId: 'abc' })
    expect(parseNodeHref('unyra:nodes/100%测试')).toEqual({ nodeId: '100%测试' })
    expect(parseNodeHref('unyra:nodes/')).toBeNull()
    expect(parseNodeHref('')).toBeNull()
  })

  it('尾巴上的行号 / 行区间 / 原句仍可选', () => {
    expect(parseNodeHref('unyra:nodes/abc#L12')).toEqual({ nodeId: 'abc', line: 12 })
    expect(parseNodeHref('unyra:nodes/abc#L12-L20')).toEqual({ nodeId: 'abc', line: 12, endLine: 20 })
    expect(parseNodeHref('unyra:nodes/abc#L12@%E5%88%87%E7%BA%BF%E6%96%9C%E7%8E%87')).toEqual({
      nodeId: 'abc',
      line: 12,
      select: '切线斜率',
    })
    expect(nodeIdFromHref('unyra:nodes/abc#L12@切线斜率')).toBe('abc')
  })

  it('旧 moji:doc / moji:node 与并行 doc 协议不再解析', () => {
    expect(parseNodeHref('moji:doc/#5e1b9f07-3655-4d7a-be82-28e9578cd4d2/teaching')).toBeNull()
    expect(parseNodeHref('unyra:doc/5e1b9f07-3655-4d7a-be82-28e9578cd4d2/teaching')).toBeNull()
    expect(parseNodeHref('moji:node/abc')).toBeNull()
    expect(parseNodeHref('unyra:node/abc')).toBeNull()
  })

  it('选词生成的词条链接也走新协议', () => {
    expect(replaceTermWithLink('切线斜率是导数', '切线斜率', 'abc')).toBe(
      '[切线斜率](unyra:nodes/abc)是导数',
    )
  })

  it('读盘迁移把旧教学文档 / 旧节点链接改写成 unyra:nodes', () => {
    const id = '5e1b9f07-3655-4d7a-be82-28e9578cd4d2'
    expect(migrateLegacyNodeLinksText(`[第一章](moji:doc/#${id}/teaching)`)).toBe(
      `[第一章](unyra:nodes/${id})`,
    )
    expect(migrateLegacyNodeLinksText(`[节点](moji:node/${id})`)).toBe(`[节点](unyra:nodes/${id})`)
    expect(migrateLegacyNodeLinksText(`[节点](unyra:node/${id})`)).toBe(`[节点](unyra:nodes/${id})`)
    // Legacy note links do not match the new protocol: no hard guessing, and no accidental half-new link
    expect(migrateLegacyNodeLinksText(`[笔记](moji:doc/#${id}/note)`)).toBe(`[笔记](moji:doc/#${id}/note)`)
    // Already-migrated text stays unchanged
    expect(migrateLegacyNodeLinksText(`[第一章](unyra:nodes/${id})`)).toBe(`[第一章](unyra:nodes/${id})`)
  })

  it('store 迁移只改有旧链接的节点，没改时返回原 store', () => {
    const id = '5e1b9f07-3655-4d7a-be82-28e9578cd4d2'
    const node = {
      id,
      goalId: 'g',
      kind: 'doc',
      title: '第一章',
      data: { teaching: `[第一章](moji:doc/#${id}/teaching)`, description: '' },
    } as unknown as NodeRecord
    const store = { nodes: { [id]: node } } as unknown as LearnStore
    const migrated = migrateLegacyNodeLinksInStore(store)
    expect((migrated.nodes[id] as NodeRecord<'doc'>).data.teaching).toBe(`[第一章](unyra:nodes/${id})`)
    expect(migrated).not.toBe(store)
    expect(migrateLegacyNodeLinksInStore(migrated)).toBe(migrated)
  })
})

describe('unyra:nodes 点击分派', () => {
  it('路径链接把分段原样交给宿主，而不是拼成一个 id', () => {
    const seen: Array<{ segments: string[]; line?: number }> = []
    setNodeLinkHandler((t) => seen.push({ segments: t.segments, ...(t.line ? { line: t.line } : {}) }))
    const anchor = document.createElement('a')
    anchor.setAttribute('href', 'unyra:nodes/高中生物/细胞代谢#L12')
    const span = document.createElement('span')
    anchor.appendChild(span)
    document.body.appendChild(anchor)

    expect(tryNodeLinkFromEvent({ target: span })).toBe(true)
    expect(seen).toEqual([{ segments: ['高中生物', '细胞代谢'], line: 12 }])
    setNodeLinkHandler(null)
    anchor.remove()
  })
})

describe('正文里的 learn 概念索引', () => {
  it('按出现顺序汇总 unyra:learn / moji:learn，解析 title 与 at', () => {
    const src = [
      '# 学习路线',
      '[极限](unyra:learn "从数列到函数")',
      '[导数](unyra:learn?at=%E7%AC%AC%E4%B8%80%E7%AB%A0%20%E5%87%BD%E6%95%B0%E4%B8%8E%E6%9E%81%E9%99%90 "变化率")',
      "[积分](moji:learn '面积')",
      '[级数](moji:learn?at=%E7%AC%AC%E4%BA%8C%E7%AB%A0 "无限求和")',
    ].join('\n')
    expect(learnLinksInMarkdown(src)).toEqual([
      { term: '极限', hint: '从数列到函数', at: '', count: 1 },
      { term: '导数', hint: '变化率', at: '第一章 函数与极限', count: 1 },
      { term: '积分', hint: '面积', at: '', count: 1 },
      { term: '级数', hint: '无限求和', at: '第二章', count: 1 },
    ])
  })

  it('同一概念在同一宿主下只留一条并记次数；不同宿主分开', () => {
    const src = [
      '[极限](unyra:learn "第一次")',
      '[极限](unyra:learn "第二次")',
      '[极限](unyra:learn?at=第一章 "另一处")',
    ].join('\n')
    expect(learnLinksInMarkdown(src)).toEqual([
      { term: '极限', hint: '第一次', at: '', count: 2 },
      { term: '极限', hint: '另一处', at: '第一章', count: 1 },
    ])
  })

  it('跳过围栏代码块、行内代码与图片，也支持括号形式的 title', () => {
    const src = [
      '```md',
      '[代码块](unyra:learn "不该出现")',
      '```',
      '行内 `[行内](unyra:learn "也不算")` 结束。',
      '![图片](unyra:learn)',
      '[**真正的概念**](unyra:learn (括号说明))',
    ].join('\n')
    expect(learnLinksInMarkdown(src)).toEqual([
      { term: '真正的概念', hint: '括号说明', at: '', count: 1 },
    ])
  })

  it('普通链接、坏链接与空文字不计入', () => {
    const src = [
      '[节点](unyra:nodes/abc)',
      '[](unyra:learn "空")',
      '[没写完](unyra:learn',
      '[外链](https://example.com)',
    ].join('\n')
    expect(learnLinksInMarkdown(src)).toEqual([])
  })

  it('缩进在列表里的概念照常计入', () => {
    const src = ['- 第一章', '    - [极限](unyra:learn "数列")'].join('\n')
    expect(learnLinksInMarkdown(src)).toEqual([
      { term: '极限', hint: '数列', at: '', count: 1 },
    ])
  })
})

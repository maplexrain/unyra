/**
 * 节点链接协议（见 src/lib/nodeLink）。
 *
 * 钉死两件事：新语法只认 `unyra:nodes/<nodeId>`（可选 `#L12@原句`），
 * 以及旧 `moji:doc` / `moji:node` 语法不再进入解析——后者曾把 `#uuid/teaching`
 * 误当成「当前位置的行锚点」，点章节链接反而落在当前节点。
 */
import { describe, expect, it } from 'vitest'

import {
  NODE_LINK_SCHEME,
  nodeIdFromHref,
  nodeLinkHref,
  nodeLinkMarkdown,
  parseNodeHref,
  replaceTermWithLink,
} from '../src/lib/nodeLink'
import { migrateLegacyNodeLinksInStore, migrateLegacyNodeLinksText } from '../src/lib/migration/legacyNodeLinks'
import type { LearnStore } from '../src/learn/types'
import type { NodeRecord } from '../src/learn/v4/types'

describe('unyra:nodes 节点链接', () => {
  it('生成的是 unyra:nodes/<节点 id>', () => {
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
    // 旧笔记链接语义对不上新协议，不硬猜，也不误伤成半截新链接
    expect(migrateLegacyNodeLinksText(`[笔记](moji:doc/#${id}/note)`)).toBe(`[笔记](moji:doc/#${id}/note)`)
    // 已迁移过的文本保持不变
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

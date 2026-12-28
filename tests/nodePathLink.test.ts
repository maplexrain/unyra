// @vitest-environment happy-dom
/**
 * Title paths in node links (`unyra:nodes/Biology/Cell metabolism`), see resolveNodePathStrict.
 *
 * What is pinned down here is the **strictness**: a path link is a claim about structure, so every
 * segment must be a real child of the one before it. resolveNode (the api's resolver) deliberately
 * falls back to "the last title anywhere in the goal"; links must not, otherwise a stale link
 * silently opens an unrelated node.
 */
import { describe, expect, it } from 'vitest'

import { resolveNodePathStrict } from '../src/learn/paths'
import { parseNodeHref, parseNodePathHref } from '../src/lib/nodeLink'
import { renderNote } from '../src/lib/markdown'
import { emptyLearnStore } from '../src/learn/store/empty'
import type { LearnStore } from '../src/learn/types'
import type { NodeRecord } from '../src/learn/v4/types'

const ROOT = 'n-biology'
const METABOLISM = 'n-metabolism'
const PHOTOSYNTHESIS = 'n-photosynthesis'
const GLYCOLYSIS = 'n-glycolysis'
const CALCULUS = 'n-calculus'
const OTHER_GOAL_METABOLISM = 'n-metabolism-2'

function doc(id: string, title: string, goalId: string): NodeRecord<'doc'> {
  return {
    id,
    goalId,
    kind: 'doc',
    title,
    createdAt: 1,
    updatedAt: 1,
    data: { teaching: '# ' + title, description: '', status: 'learning', annotationIds: [], origin: 'user' },
  }
}

function edge(from: string, to: string) {
  return { from, to, createdAt: 1 }
}

function fixture(): LearnStore {
  const base = emptyLearnStore()
  return {
    ...base,
    activeGoalId: 'g1',
    goals: [
      { id: 'g1', title: '高中生物', question: '', rootNodeId: ROOT, createdAt: 1, updatedAt: 1 },
      { id: 'g2', title: '另一个目标', question: '', rootNodeId: OTHER_GOAL_METABOLISM, createdAt: 1, updatedAt: 1 },
    ],
    nodes: {
      [ROOT]: doc(ROOT, '高中生物', 'g1'),
      [METABOLISM]: doc(METABOLISM, '细胞代谢', 'g1'),
      [PHOTOSYNTHESIS]: doc(PHOTOSYNTHESIS, '光合作用', 'g1'),
      [GLYCOLYSIS]: doc(GLYCOLYSIS, '糖酵解', 'g1'),
      [CALCULUS]: doc(CALCULUS, '高等数学', 'g1'),
      [OTHER_GOAL_METABOLISM]: doc(OTHER_GOAL_METABOLISM, '细胞代谢', 'g2'),
      'n-other-only': doc('n-other-only', '独有标题', 'g2'),
    } as LearnStore['nodes'],
    edges: [
      edge(ROOT, METABOLISM),
      edge(ROOT, PHOTOSYNTHESIS),
      edge(METABOLISM, GLYCOLYSIS),
    ],
  }
}

describe('unyra:nodes 名称路径：解析', () => {
  it('多段路径按段切开，尾部的行号 / 原句仍然有效', () => {
    expect(parseNodePathHref('unyra:nodes/高中生物/细胞代谢')).toEqual({
      segments: ['高中生物', '细胞代谢'],
    })
    expect(parseNodePathHref('unyra:nodes/高中生物/细胞代谢#L12@酶')).toEqual({
      segments: ['高中生物', '细胞代谢'],
      line: 12,
      select: '酶',
    })
  })

  it('段内的 %2F 不会变成新的分段', () => {
    expect(parseNodePathHref('unyra:nodes/A%2FB/C')?.segments).toEqual(['A/B', 'C'])
  })

  it('首尾多余的空段被忽略；全空仍算坏链接', () => {
    expect(parseNodePathHref('unyra:nodes//高中生物//细胞代谢/')?.segments).toEqual(['高中生物', '细胞代谢'])
    expect(parseNodePathHref('unyra:nodes///')).toBeNull()
  })

  it('parseNodeHref 只认单段：多段路径不退回成"一个写着斜杠的 id"', () => {
    expect(parseNodeHref('unyra:nodes/abc')).toEqual({ nodeId: 'abc' })
    expect(parseNodeHref('unyra:nodes/高中生物/细胞代谢')).toBeNull()
  })

  it('渲染成可点的 in-app href：中文路径不被清洗器吃掉', () => {
    const html = renderNote('[细胞代谢](unyra:nodes/高中生物/细胞代谢)')
    expect(html).toContain('>细胞代谢</a>')
    // 百分号编码与否都不影响解析：分段后每段各自 decode
    expect(parseNodePathHref(hrefInHtml(html))?.segments).toEqual(['高中生物', '细胞代谢'])
  })
})

/** The href of the first anchor in a rendered fragment (empty when there is none) */
function hrefInHtml(html: string): string {
  const m = /href="([^"]+)"/.exec(html)
  return m ? m[1] : ''
}

describe('unyra:nodes 名称路径：严格父子链', () => {
  it('标题路径按层级走通', () => {
    const r = resolveNodePathStrict(fixture(), 'g1', ['高中生物', '细胞代谢'])
    expect(r).toEqual({ ok: true, node: expect.objectContaining({ id: METABOLISM }) })
    expect(resolveNodePathStrict(fixture(), 'g1', ['高中生物', '细胞代谢', '糖酵解'])).toEqual({
      ok: true,
      node: expect.objectContaining({ id: GLYCOLYSIS }),
    })
  })

  it('单段也能按标题命中（不必带 uuid）', () => {
    expect(resolveNodePathStrict(fixture(), 'g1', ['细胞代谢'])).toEqual({
      ok: true,
      node: expect.objectContaining({ id: METABOLISM }),
    })
  })

  it('标题与 uuid 可以混用，两个方向都行', () => {
    expect(resolveNodePathStrict(fixture(), 'g1', [ROOT, '细胞代谢'])).toEqual({
      ok: true,
      node: expect.objectContaining({ id: METABOLISM }),
    })
    expect(resolveNodePathStrict(fixture(), 'g1', ['高中生物', METABOLISM])).toEqual({
      ok: true,
      node: expect.objectContaining({ id: METABOLISM }),
    })
  })

  it('父标题空格 / 全角空格容忍：按 key 比，不按字节比', () => {
    expect(resolveNodePathStrict(fixture(), 'g1', [' 高中生物 ', '细胞\u3000代谢'])).toEqual({
      ok: true,
      node: expect.objectContaining({ id: METABOLISM }),
    })
  })

  it('链条不成立就是无效链接，不会退回去找同名节点', () => {
    // 糖酵解存在，但挂在细胞代谢下，不是高中生物的直接子节点
    expect(resolveNodePathStrict(fixture(), 'g1', ['高中生物', '糖酵解'])).toEqual({
      ok: false,
      segment: '糖酵解',
      depth: 1,
    })
    // 层级写反
    expect(resolveNodePathStrict(fixture(), 'g1', ['细胞代谢', '高中生物'])).toEqual({
      ok: false,
      segment: '高中生物',
      depth: 1,
    })
    // 首段不存在
    expect(resolveNodePathStrict(fixture(), 'g1', ['不存在', '细胞代谢'])).toEqual({
      ok: false,
      segment: '不存在',
      depth: 0,
    })
    // 中间段断掉
    expect(resolveNodePathStrict(fixture(), 'g1', ['高中生物', '不存在', '糖酵解'])).toEqual({
      ok: false,
      segment: '不存在',
      depth: 1,
    })
  })

  it('标题只在当前目标里找；uuid 是全局的', () => {
    // 另一个目标里也有「细胞代谢」，但这里是 g1 的那一个
    expect(resolveNodePathStrict(fixture(), 'g1', ['细胞代谢'])).toEqual({
      ok: true,
      node: expect.objectContaining({ id: METABOLISM }),
    })
    expect(resolveNodePathStrict(fixture(), 'g2', ['细胞代谢'])).toEqual({
      ok: true,
      node: expect.objectContaining({ id: OTHER_GOAL_METABOLISM }),
    })
    // 只存在于别的目标的标题，在本目标里不算命中（不能随遍历顺序漂移）
    expect(resolveNodePathStrict(fixture(), 'g1', ['独有标题'])).toMatchObject({ ok: false })
    expect(resolveNodePathStrict(fixture(), 'g2', ['独有标题'])).toEqual({
      ok: true,
      node: expect.objectContaining({ id: 'n-other-only' }),
    })
    // 用 id 点名另一个目标里的节点是允许的
    expect(resolveNodePathStrict(fixture(), 'g1', [OTHER_GOAL_METABOLISM])).toEqual({
      ok: true,
      node: expect.objectContaining({ id: OTHER_GOAL_METABOLISM }),
    })
  })

  it('空路径直接无效', () => {
    expect(resolveNodePathStrict(fixture(), 'g1', [])).toEqual({ ok: false, segment: '', depth: 0 })
    expect(resolveNodePathStrict(fixture(), 'g1', ['', '  '])).toEqual({ ok: false, segment: '', depth: 0 })
  })
})
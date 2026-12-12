import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { KnowledgeBasePage } from '../src/components/learn/knowledge/KnowledgeBasePage'
import { emptyLearnStore } from '../src/learn/store/empty'
import type { LearnStore } from '../src/learn/types'
import type { GoalKnowledgeItem } from '../src/learn/types/knowledge'
import type { NodeRecord } from '../src/learn/v4/types'

const doc: NodeRecord<'doc'> = {
  id: 'doc-1',
  goalId: 'g1',
  kind: 'doc',
  title: '极限',
  createdAt: 1,
  updatedAt: 1,
  data: { teaching: '正文', description: '', status: 'learning', annotationIds: [], origin: 'user' },
}

const entries: GoalKnowledgeItem[] = [
  {
    id: 'k1',
    term: '极限',
    summary: '',
    sourceNodeId: 'doc-1',
    sourceTitle: '极限',
    createdAt: 1,
    updatedAt: 10,
    annotation: {
      id: 'a1',
      term: '极限',
      body: '',
      kind: 'note',
      anchor: { type: 'doc', start: 0, end: 2, quote: '极限' },
    },
  },
  {
    id: 'k2',
    term: '标记词',
    summary: '',
    createdAt: 2,
    annotation: { id: 'a2', term: '标记词', body: '', kind: 'note' },
  },
]

function store(): LearnStore {
  return {
    ...emptyLearnStore(),
    activeGoalId: 'g1',
    goals: [{ id: 'g1', title: '微积分', question: '微积分', rootNodeId: null, createdAt: 1, updatedAt: 1 }],
    nodes: { [doc.id]: doc },
    knowledge: { g1: entries },
  }
}

describe('知识库双栏布局', () => {
  it('左侧词条文档流 + 右侧详情；不再有顶部通栏与统计卡', () => {
    const html = renderToStaticMarkup(
      <KnowledgeBasePage store={store()} goalId="g1" onLocate={() => {}} onDelete={() => {}} />,
    )
    expect(html).toContain('释义')
    expect(html).toContain('微积分')
    expect(html).toContain('全部')
    expect(html).toContain('标记词')
    expect(html).toContain('极限')
    expect(html).toContain('这条标记只有原文高亮')
    // 搜索、来源、定位、删除都在详情里
    expect(html).toContain('搜索词条、正文或来源')
    expect(html).toContain('来源：')
    expect(html).toContain('打开并定位')
    expect(html).toContain('删除')
    // 词条之间用逗号连成一段，且每个词条是超链接，不是列表项按钮
    expect(html).toMatch(/<a[^>]*href="#kb-k1"[^>]*>极限<\/a>/)
    expect(html).toContain('aria-current="page"')
    expect(html.indexOf('极限')).toBeLessThan(html.indexOf('，'))
    expect(html.indexOf('，')).toBeLessThan(html.indexOf('标记词'))
    expect(html).not.toContain('按来源统计')
    expect(html).not.toContain('最近更新')
    expect(html).not.toContain('当前目标的注解总数')
    expect(html).not.toContain('sticky top-0 z-10')
  })

  it('空知识库保留左右两栏的空态', () => {
    const html = renderToStaticMarkup(
      <KnowledgeBasePage store={{ ...store(), knowledge: {} }} goalId="g1" />,
    )
    expect(html).toContain('这个目标还没有注解')
    expect(html).toContain('在文档、网页或 PDF 里选中文字')
  })
})

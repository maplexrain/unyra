// @vitest-environment happy-dom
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
      body: '数列逼近的那个值',
      kind: 'understand',
      anchor: { type: 'doc', start: 0, end: 2, quote: '极限' },
      glosses: [
        { id: 'g-word', body: '数列逼近的那个值', kind: 'word', source: 'ai' },
        {
          id: 'g-sentence',
          body: '整句的意思是说：无论给多小的误差，后面总能贴得比它还近。',
          kind: 'sentence',
          source: 'manual',
          thread: [{ role: 'user', content: '能举个反例吗？', at: 3 }],
        },
      ],
      primaryGlossId: 'g-word',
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

describe('释义库双栏布局', () => {
  it('左侧按词 / 句分组，右侧平铺每条释义', () => {
    const html = renderToStaticMarkup(
      <KnowledgeBasePage store={store()} goalId="g1" onLocate={() => {}} onDelete={() => {}} />,
    )
    expect(html).toContain('释义')
    expect(html).toContain('微积分')
    // The filter dimension switches to word / sentence / no explanation
    expect(html).toContain('全部')
    expect(html).toContain('词释义')
    expect(html).toContain('句释义')
    expect(html).toContain('无释义')
    expect(html).toContain('标记词')
    expect(html).toContain('极限')
    // The detail lists both explanations (the body is rendered client-side by MarkdownView; SSR has only the container),
    // split into word / sentence columns; explanations no longer tag AI / manual source, and the main explanation is called "current explanation" in the local markers
    expect(html).not.toContain('AI 释义')
    expect(html).not.toContain('手动释义')
    expect(html).toContain('当前释义')
    expect(html).toContain('1 条追问')
    expect(html).toContain('2 条释义')
    // Search, source, locate, and delete all live in the detail
    expect(html).toContain('搜索词条、释义或来源')
    expect(html).toContain('来源：')
    expect(html).toContain('打开并定位')
    expect(html).toContain('删除')
    // Entries are hyperlinks (not buttons), grouped in word → sentence → no-explanation order
    expect(html).toMatch(/<a[^>]*href="#kb-k1"[^>]*>极限<\/a>/)
    expect(html).toContain('aria-current="page"')
    expect(html.indexOf('词释义')).toBeLessThan(html.indexOf('句释义'))
    expect(html.indexOf('句释义')).toBeLessThan(html.indexOf('无释义'))
    expect(html.indexOf('href="#kb-k1"')).toBeLessThan(html.indexOf('href="#kb-k2"'))
    expect(html).not.toContain('按来源统计')
    expect(html).not.toContain('最近更新')
    expect(html).not.toContain('当前目标的注解总数')
    expect(html).not.toContain('sticky top-0 z-10')
  })

  it('空知识库保留左右两栏的空态', () => {
    const html = renderToStaticMarkup(
      <KnowledgeBasePage store={{ ...store(), knowledge: {} }} goalId="g1" />,
    )
    expect(html).toContain('这个目标还没有释义')
    expect(html).toContain('在文档、网页或 PDF 里选中文字')
  })
})
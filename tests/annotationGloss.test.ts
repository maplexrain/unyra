/**
 * Annotation + gloss data model: legacy annotation conversion, primary gloss, adding/removing
 * glosses, and global annotation read/write.
 *
 * This layer is the foundation of the "understand / annotation → annotation + gloss" refactor:
 * before rendering and the UI are hooked up, pin down "legacy data reads correctly, new data
 * writes back", so glosses are not lost during migration.
 */
import { describe, expect, it } from 'vitest'
import {
  createAnnotation,
  createGloss,
  followUpCountOfGloss,
  glossBodyOf,
  glossesOf,
  guessGlossKind,
  primaryGlossOf,
  withGloss,
  withPrimaryGloss,
  withoutGloss,
} from '../src/learn/annotationModel'
import { sanitizeAnnotationList } from '../src/learn/knowledgeAnnotations'
import type { Annotation } from '../src/learn/types'

function legacy(overrides: Partial<Annotation> = {}): Annotation {
  return {
    id: 'a1',
    term: '极限',
    body: '当自变量无限接近某点时，函数值无限接近某个数。',
    kind: 'understand',
    anchor: { type: 'doc', start: 0, end: 2, quote: '极限' },
    ...overrides,
  }
}

describe('释义模型', () => {
  it('旧 understand 注解折算成一条 AI 释义', () => {
    const list = glossesOf(legacy())
    expect(list).toHaveLength(1)
    expect(list[0]!.source).toBe('ai')
    expect(list[0]!.kind).toBe('word')
    expect(primaryGlossOf(legacy())?.body).toContain('无限接近')
  })

  it('旧 note 注解折算成一条手动释义，空 body 的旧标记没有释义', () => {
    expect(glossesOf(legacy({ kind: 'note' }))[0]!.source).toBe('manual')
    expect(glossesOf(legacy({ kind: 'note', body: '   ' }))).toEqual([])
    expect(primaryGlossOf(legacy({ kind: 'note', body: '' }))).toBeNull()
    expect(glossBodyOf(legacy({ kind: 'note', body: '' }))).toBe('')
  })

  it('词 / 句粒度：短词是词释义，带句读或偏长的是句释义', () => {
    expect(guessGlossKind('极限')).toBe('word')
    expect(guessGlossKind('这句话讲的是极限的存在性。')).toBe('sentence')
    expect(guessGlossKind('当自变量无限接近某点时函数值无限接近某个确定的数')).toBe('sentence')
  })

  it('一条标记可以挂多条释义，第一释义决定默认展示的那条', () => {
    const base = createAnnotation({ term: '极限', body: '', kind: 'note', anchor: { type: 'term', term: '极限' } })
    const word = createGloss({ body: '词义：趋近的目标值。', kind: 'word', source: 'manual' })
    const sentence = createGloss({ body: '句义：这一段在说极限的定义。', kind: 'sentence', source: 'ai' })
    const one = withGloss(base, word)
    const two = withGloss(one, sentence)
    expect(glossesOf(two)).toHaveLength(2)
    // Appending the second gloss does not steal the primary gloss
    expect(primaryGlossOf(two)?.id).toBe(word.id)
    expect(two.body).toBe(word.body)
    const switched = withPrimaryGloss(two, sentence.id)
    expect(primaryGlossOf(switched)?.id).toBe(sentence.id)
    expect(switched.body).toBe(sentence.body)
  })

  it('删掉第一释义后自动指向剩下的第一条；删空后回到「只有标记」', () => {
    const base = createAnnotation({ term: '极限', body: '', kind: 'note', anchor: { type: 'term', term: '极限' } })
    const a = createGloss({ body: 'A', kind: 'word', source: 'ai' })
    const b = createGloss({ body: 'B', kind: 'word', source: 'ai' })
    const both = withGloss(withGloss(base, a), b)
    const onlyB = withoutGloss(both, a.id)
    expect(primaryGlossOf(onlyB)?.id).toBe(a.id === b.id ? b.id : b.id)
    expect(primaryGlossOf(onlyB)?.body).toBe('B')
    const none = withoutGloss(onlyB, b.id)
    expect(glossesOf(none)).toEqual([])
    expect(none.body).toBe('')
    expect(none.primaryGlossId).toBeUndefined()
  })

  it('追问轮数按 user 轮次统计', () => {
    const gloss = createGloss({
      body: 'x',
      kind: 'word',
      source: 'ai',
      thread: [
        { role: 'user', content: '为什么？', at: 1 },
        { role: 'assistant', content: '因为……', at: 2 },
        { role: 'user', content: '再举个例子', at: 3 },
      ],
    })
    expect(followUpCountOfGloss(gloss)).toBe(2)
    expect(followUpCountOfGloss(null)).toBe(0)
  })
})

describe('释义的持久化清洗', () => {
  it('glosses / 第一释义 / 全局标记都能存回来', () => {
    const [a] = sanitizeAnnotationList([
      {
        id: 'a1',
        term: '极限',
        body: '词义',
        kind: 'note',
        global: true,
        primaryGlossId: 'g2',
        glosses: [
          { id: 'g1', body: '词义', kind: 'word', source: 'manual' },
          { id: 'g2', body: '句义', kind: 'sentence', source: 'ai', thread: [{ role: 'user', content: 'q', at: 1 }] },
          { id: 'g3', body: '   ', kind: 'word', source: 'ai' },
        ],
        anchor: { type: 'doc', start: 0, end: 2, quote: '极限' },
      },
    ])
    expect(a!.glosses).toHaveLength(2)
    expect(a!.primaryGlossId).toBe('g2')
    expect(a!.global).toBe(true)
    expect(primaryGlossOf(a!)?.body).toBe('句义')
    expect(a!.glosses![1]!.thread).toHaveLength(1)
  })

  it('没有释义的标记照样是合法数据', () => {
    const [a] = sanitizeAnnotationList([
      { id: 'a2', term: '标记', body: '', kind: 'note', anchor: { type: 'doc', start: 3, end: 5, quote: '标记' } },
    ])
    expect(glossesOf(a!)).toEqual([])
    expect(a!.glosses).toBeUndefined()
  })
})
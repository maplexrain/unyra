// @vitest-environment happy-dom
/**
 * Global mark semantics (the one the user repeatedly corrected):
 * - At A, mark a=α and enable global → C occurrences without a local mark also get marked and show α;
 * - At B, manually marked with current gloss β → B shows only β, not overwritten by the global α;
 * - Disable global → back to the original A occurrence, anchor backup cleared.
 */
import { describe, expect, it } from 'vitest'
import {
  annotationDomKey,
  createAnnotation,
  createGloss,
  glossBodyOf,
  withGlobalMark,
  withGloss,
  withoutGlobalMark,
} from '../src/learn/annotationModel'
import { hydrateAnnotations } from '../src/lib/annotation'
import { syncAnnotations } from '../src/lib/annotation/patch'
import type { Annotation } from '../src/learn/types'

function gloss(body: string): ReturnType<typeof createGloss> {
  return createGloss({ body, kind: 'word', source: 'manual' })
}

function marked(overrides: Partial<Annotation>): Annotation {
  const base = createAnnotation({
    term: '导数',
    body: '',
    kind: 'note',
    anchor: { type: 'term', term: '导数' },
    ...overrides,
  })
  return base
}

describe('全局标记的模型往返', () => {
  it('开全局：锚点换成词条，原锚点备份；关全局：原样还回去', () => {
    const local = withGloss(
      marked({ id: 'a', anchor: { type: 'doc', start: 4, end: 6, quote: '导数' } }),
      gloss('α：变化率'),
    )
    const global = withGlobalMark(local)
    expect(global.global).toBe(true)
    expect(global.anchor).toEqual({ type: 'term', term: '导数' })
    expect(global.localAnchor).toEqual({ type: 'doc', start: 4, end: 6, quote: '导数' })

    const back = withoutGlobalMark(global)
    expect(back.global).toBeUndefined()
    expect(back.localAnchor).toBeUndefined()
    expect(back.anchor).toEqual({ type: 'doc', start: 4, end: 6, quote: '导数' })
    // The gloss carries over; switching does not change the current/first gloss
    expect(glossBodyOf(back)).toBe('α：变化率')
  })
})

describe('全局标记的渲染', () => {
  it('全局铺满未标记的出现处，已有局部标记的那一处保留自己的当前释义', () => {
    const root = document.createElement('div')
    root.innerHTML = '<p>导数 是 导数，另一个 导数 也一样。</p>'

    // At A: global mark, first gloss α
    const global = withGloss(
      withGlobalMark(marked({ id: 'g' })),
      gloss('α：函数的变化率'),
    )
    // At B: manual mark, current gloss β (second occurrence)
    const local = withGloss(
      marked({ id: 'l', anchor: { type: 'term', term: '导数', occurrence: 1 } }),
      gloss('β：这一处我自己的理解'),
    )

    hydrateAnnotations(root, [global, local])

    const spans = Array.from(root.querySelectorAll<HTMLElement>('.moji-anno'))
    expect(spans).toHaveLength(3)
    expect(spans.map((s) => s.textContent)).toEqual(['导数', '导数', '导数'])

    const localSpan = spans.find((s) => s.dataset.annoId === annotationDomKey(local))!
    expect(localSpan).toBeTruthy()
    expect(localSpan.dataset.anno).toContain('β')
    // A local mark is not nested inside the global mark
    expect(localSpan.querySelector('.moji-anno')).toBeNull()

    const globalSpans = spans.filter((s) => s.dataset.annoId === annotationDomKey(global))
    expect(globalSpans).toHaveLength(2)
    for (const span of globalSpans) {
      expect(span.dataset.anno).toContain('α')
    }
    // The original spot is drawn as a local copy of the global mark; only fallback occurrences carry the flag
    expect(globalSpans.some((s) => s.dataset.annoGlobal === '1')).toBe(true)
    expect(globalSpans.some((s) => s.dataset.annoGlobal !== '1')).toBe(true)
  })

  it('关掉全局后只剩原来那一处', () => {
    const root = document.createElement('div')
    root.innerHTML = '<p>导数 与 导数</p>'
    const global = withGloss(withGlobalMark(marked({ id: 'g' })), gloss('α'))
    hydrateAnnotations(root, [global])
    expect(root.querySelectorAll('.moji-anno')).toHaveLength(2)

    const local = withoutGlobalMark(global)
    const root2 = document.createElement('div')
    root2.innerHTML = '<p>导数 与 导数</p>'
    hydrateAnnotations(root2, [local])
    // The original occurrence's doc/term anchor is marked only once
    expect(root2.querySelectorAll('.moji-anno')).toHaveLength(1)
  })

  it('删掉局部标记后，全局标记立刻补上那一处', () => {
    const root = document.createElement('div')
    root.innerHTML = '<p>导数 与 导数</p>'
    const global = withGloss(withGlobalMark(marked({ id: 'g' })), gloss('α'))
    const local = withGloss(
      marked({ id: 'l', anchor: { type: 'term', term: '导数', occurrence: 1 } }),
      gloss('β'),
    )
    hydrateAnnotations(root, [global, local])
    expect(root.querySelectorAll('.moji-anno')).toHaveLength(2)

    // User deletes the local mark at B: that occurrence falls back to the global first gloss α
    syncAnnotations(root, [global, local], [global])
    const spans = Array.from(root.querySelectorAll<HTMLElement>('.moji-anno'))
    expect(spans).toHaveLength(2)
    for (const span of spans) {
      expect(span.dataset.annoId).toBe(annotationDomKey(global))
      expect(span.dataset.anno).toContain('α')
    }
  })
})
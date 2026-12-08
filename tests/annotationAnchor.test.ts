// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import type { Annotation } from '../src/learn/types'
import { annotationDomKey } from '../src/learn/annotationModel'
import { addAnnotation, removeAnnotation } from '../src/learn/v4/viewSessions'
import { docNode, makeV4Store } from './v4/storeFixture'
import { annotationTargetsAtRange, hydrateAnnotations, syncAnnotations } from '../src/lib/annotation'

function mark(id: string, start: number, end: number, quote: string): Annotation {
  return {
    id,
    term: quote,
    body: '',
    kind: 'note',
    anchor: { type: 'doc', start, end, quote },
  }
}

function makeRoot(): { root: HTMLElement; source: string } {
  const root = document.createElement('div')
  root.innerHTML = '<p>甲词 中间 甲词 结尾</p>'
  return { root, source: '甲词 中间 甲词 结尾' }
}

describe('annotation doc anchor', () => {
  it('同一页两个相同词条按源文区间各标一处，互不抢占', () => {
    const { root, source } = makeRoot()
    const first = mark('first', 0, 2, '甲词')
    const second = mark('second', 6, 8, '甲词')
    hydrateAnnotations(root, [first, second], undefined, source)

    const spans = Array.from(root.querySelectorAll<HTMLElement>('.moji-anno'))
    expect(spans.map((s) => s.textContent)).toEqual(['甲词', '甲词'])
    expect(spans.map((s) => s.dataset.annoId)).toEqual([annotationDomKey(first), annotationDomKey(second)])
  })

  it('选区命中只返回压在这一处的那条 id', () => {
    const { root, source } = makeRoot()
    const first = mark('first', 0, 2, '甲词')
    const second = mark('second', 6, 8, '甲词')
    hydrateAnnotations(root, [first, second], undefined, source)

    const secondText = Array.from(root.querySelectorAll<HTMLElement>('.moji-anno')).find(
      (s) => s.dataset.annoId === annotationDomKey(second),
    )!.firstChild as Text
    const range = document.createRange()
    range.setStart(secondText, 0)
    range.setEnd(secondText, 2)

    expect(annotationTargetsAtRange(root, range).map((t) => t.id)).toEqual([annotationDomKey(second)])
  })

  it('删掉第一条只拆它自己的 span，第二条仍在原处', () => {
    const { root, source } = makeRoot()
    const first = mark('first', 0, 2, '甲词')
    const second = mark('second', 6, 8, '甲词')
    hydrateAnnotations(root, [first, second], undefined, source)

    syncAnnotations(root, [first, second], [second], source)
    const spans = Array.from(root.querySelectorAll<HTMLElement>('.moji-anno'))
    expect(spans).toHaveLength(1)
    expect(spans[0].dataset.annoId).toBe(annotationDomKey(second))
    expect(spans[0].textContent).toBe('甲词')
    expect(root.textContent).toBe('甲词 中间 甲词 结尾')
  })

  it('再补回第一条不会把第二条挤掉', () => {
    const { root, source } = makeRoot()
    const first = mark('first', 0, 2, '甲词')
    const second = mark('second', 6, 8, '甲词')
    hydrateAnnotations(root, [second], undefined, source)

    syncAnnotations(root, [second], [first, second], source)
    const spans = Array.from(root.querySelectorAll<HTMLElement>('.moji-anno'))
    expect(spans.map((s) => s.textContent)).toEqual(['甲词', '甲词'])
    expect(spans.map((s) => s.dataset.annoId)).toEqual([annotationDomKey(first), annotationDomKey(second)])
  })

  it('store 层同词条写两次是两条独立记录，删一条不动另一条', () => {
    const store = makeV4Store([docNode('n1', '测试节点', 'g1', '甲词 中间 甲词 结尾')], [])
    const first = addAnnotation(store, 'n1', {
      term: '甲词',
      body: '',
      kind: 'note',
      anchor: { type: 'doc', start: 0, end: 2, quote: '甲词' },
    })
    const second = addAnnotation(first, 'n1', {
      term: '甲词',
      body: '',
      kind: 'note',
      anchor: { type: 'doc', start: 6, end: 8, quote: '甲词' },
    })
    const list = (second.nodes.n1.data as { annotations: Annotation[] }).annotations
    expect(list).toHaveLength(2)
    expect(list.map((a) => a.id).filter(Boolean)).toHaveLength(2)

    const removed = removeAnnotation(second, 'n1', list[0].id!)
    expect((removed.nodes.n1.data as { annotations: Annotation[] }).annotations).toHaveLength(1)
    expect((removed.nodes.n1.data as { annotations: Annotation[] }).annotations[0].anchor).toEqual({
      type: 'doc',
      start: 6,
      end: 8,
      quote: '甲词',
    })
  })
})

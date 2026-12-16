// @vitest-environment happy-dom
/**
 * Guard test for the annotation popup card's single source of truth.
 *
 * The three consumers (doc imperative overlay / PDF React tip / web injected script)
 * share shared/annotationTipDefs; this pins: geometry definitions are complete, CSS
 * variables map one-to-one, the web script really reads from this definition, and the
 * doc overlay structure (shell + body container) is no longer written separately.
 */
import { afterEach, describe, expect, it } from 'vitest'
import {
  ANNOT_TIP,
  ANNOT_TIP_CLASS,
  annotTipCssVars,
  annotTipWidth,
} from '../shared/annotationTipDefs'
import { buildPaintScript } from '../shared/webMarks'
import { hideAnnotationPopup, showAnnotationPopup } from '../src/lib/annotation/popup'

describe('注解悬浮卡共享定义', () => {
  it('宽度按 kind 取，笔记比了解宽', () => {
    expect(annotTipWidth('note')).toBe(ANNOT_TIP.noteWidth)
    expect(annotTipWidth('understand')).toBe(ANNOT_TIP.understandWidth)
    expect(ANNOT_TIP.noteWidth).toBeGreaterThan(ANNOT_TIP.understandWidth)
  })

  it('CSS 变量覆盖文档浮层用到的所有几何', () => {
    const vars = annotTipCssVars()
    expect(vars['--annot-tip-w-note']).toBe(`${ANNOT_TIP.noteWidth}px`)
    expect(vars['--annot-tip-w-under']).toBe(`${ANNOT_TIP.understandWidth}px`)
    expect(vars['--annot-tip-radius']).toBe(`${ANNOT_TIP.radius}px`)
    expect(vars['--annot-tip-arrow']).toBe(`${ANNOT_TIP.arrowSize}px`)
    expect(vars['--annot-tip-shadow']).toBe(ANNOT_TIP.shadow)
    expect(Object.keys(vars).length).toBeGreaterThanOrEqual(13)
  })

  it('网页注入脚本的卡片尺寸来自同一份定义', () => {
    const script = buildPaintScript([{ term: '甲', body: '一句话释义', kind: 'understand' }], { dark: false })
    expect(script).toContain(`"noteWidth":${ANNOT_TIP.noteWidth}`)
    expect(script).toContain(`"understandWidth":${ANNOT_TIP.understandWidth}`)
    expect(script).toContain(`"gap":${ANNOT_TIP.gap}`)
    expect(script).toContain('TIP.understandWidth')
    expect(script).toContain('TIP.noteWidth')
    expect(script).toContain('TIP.paddingY')
  })

  it('文档浮层的标记浮层也走 .moji-anno-body 正文容器', async () => {
    const root = document.createElement('div')
    const span = document.createElement('span')
    span.className = 'moji-anno'
    span.dataset.anno = '一句话释义'
    span.dataset.annoTerm = '术语'
    span.dataset.annoId = 'anno-1'
    span.dataset.annoGlossCount = '1'
    root.appendChild(span)
    document.body.appendChild(root)

    showAnnotationPopup(span)
    const pop = document.querySelector<HTMLElement>(`.${ANNOT_TIP_CLASS.root}`)!
    expect(pop).not.toBeNull()
    const body = pop.querySelector(`.${ANNOT_TIP_CLASS.body}`)!
    expect(body.textContent).toContain('一句话释义')
    expect(pop.getAttribute('data-kind')).toBe('mark')

    hideAnnotationPopup()
    root.remove()
  })

  it('标记还没写释义时，浮层照样出现并给「添加释义」入口', async () => {
    const root = document.createElement('div')
    const span = document.createElement('span')
    span.className = 'moji-anno'
    span.dataset.anno = ''
    span.dataset.annoTerm = '术语'
    span.dataset.annoId = 'anno-2'
    span.dataset.annoGlossCount = '0'
    root.appendChild(span)
    document.body.appendChild(root)

    const { createAnnotation } = await import('../src/learn/annotationModel')
    const anno = createAnnotation({
      id: 'anno-2',
      term: '术语',
      body: '',
      kind: 'note',
      anchor: { type: 'term', term: '术语' },
    })
    const { setAnnotationActions } = await import('../src/lib/annotation')
    setAnnotationActions({ lookup: () => anno, addGloss: () => {} })
    showAnnotationPopup(span)
    const pop = document.querySelector<HTMLElement>(`.${ANNOT_TIP_CLASS.root}`)!
    expect(pop).not.toBeNull()
    expect(pop.textContent).toContain('还没有释义')
    // The gloss is all in the card: input box + add button, no second panel
    expect(pop.querySelector('.moji-tip-input')).not.toBeNull()
    expect(pop.querySelector('[data-tip-act="add"]')).not.toBeNull()
    expect(pop.querySelector('[data-act="followup"]')).toBeNull()

    hideAnnotationPopup()
    root.remove()
  })
})

afterEach(() => {
  document.body.innerHTML = ''
})

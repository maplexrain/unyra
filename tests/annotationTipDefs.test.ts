// @vitest-environment happy-dom
/**
 * 注解悬浮卡「唯一事实来源」的守门测试。
 *
 * 三个使用方（文档命令式浮层 / PDF React tip / 网页注入脚本）共用 shared/annotationTipDefs，
 * 这里钉住：几何定义齐全、CSS 变量一一对应、网页脚本真的从这份定义取数、
 * 文档浮层的结构（外壳 + 正文容器）不再各写一套。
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

  it('文档浮层的了解浮层也走 .moji-anno-body 正文容器', async () => {
    const root = document.createElement('div')
    const span = document.createElement('span')
    span.className = 'moji-anno'
    span.dataset.anno = '一句话释义'
    span.dataset.annoTerm = '术语'
    root.appendChild(span)
    document.body.appendChild(root)

    showAnnotationPopup(span)
    const pop = document.querySelector<HTMLElement>(`.${ANNOT_TIP_CLASS.root}`)!
    expect(pop).not.toBeNull()
    const body = pop.querySelector(`.${ANNOT_TIP_CLASS.body}`)!
    expect(body.textContent).toContain('一句话释义')
    expect(pop.getAttribute('data-kind')).toBe('understand')

    hideAnnotationPopup()
    root.remove()
  })
})

afterEach(() => {
  document.body.innerHTML = ''
})

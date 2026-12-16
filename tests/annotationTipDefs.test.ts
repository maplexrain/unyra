// @vitest-environment happy-dom
/**
 * Guard test for the annotation tip card's single source of truth.
 *
 * Every tab renders the same React GlossPanel (`.moji-anno-pop` + `.moji-tip-panel`); the shared
 * geometry definitions still feed the shared CSS variables and the guest web script.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ANNOT_TIP,
  ANNOT_TIP_CLASS,
  annotTipCssVars,
  annotTipWidth,
} from '../shared/annotationTipDefs'
import { buildPaintScript } from '../shared/webMarks'
import { GlossPanel } from '../src/components/learn/note/GlossPanel'
import { createGloss } from '../src/learn/annotationModel'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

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

  it('统一标记浮层：所有页签都用 GlossPanel 的 .moji-anno-body 正文容器', () => {
    const gloss = createGloss({ body: '一句话释义', kind: 'word', source: 'manual' })
    const onFollowUp = vi.fn()
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    act(() => {
      root.render(
        React.createElement(GlossPanel, {
          term: '术语',
          glosses: [gloss],
          primaryGlossId: gloss.id,
          global: false,
          mode: 'browse',
          onSaveGloss: () => {},
          onDeleteGloss: () => {},
          onSetPrimary: () => {},
          onToggleGlobal: () => {},
          onFollowUp,
          onClose: () => {},
        }),
      )
    })
    const pop = container.querySelector<HTMLElement>(`.${ANNOT_TIP_CLASS.root}`)!
    expect(pop).not.toBeNull()
    expect(pop.classList.contains('moji-tip-panel')).toBe(true)
    expect(pop.getAttribute('data-kind')).toBe('note')
    const body = pop.querySelector(`.${ANNOT_TIP_CLASS.body}`)!
    expect(body.textContent).toContain('一句话释义')
    act(() => root.unmount())
    container.remove()
  })

  it('标记还没写释义时，同一张卡直接进入管理页并给手动释义入口', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const onSaveGloss = vi.fn()
    act(() => {
      root.render(
        React.createElement(GlossPanel, {
          term: '术语',
          glosses: [],
          global: false,
          mode: 'browse',
          onSaveGloss,
          onDeleteGloss: () => {},
          onSetPrimary: () => {},
          onToggleGlobal: () => {},
          onUnmark: () => {},
          onFollowUp: () => {},
          onClose: () => {},
        }),
      )
    })
    const pop = container.querySelector<HTMLElement>('.moji-tip-panel')!
    expect(pop.getAttribute('data-level')).toBe('2')
    expect(pop.textContent).toContain('还没有释义')
    expect(pop.textContent).toContain('手动释义')
    expect(pop.textContent).toContain('AI 释义')
    expect(pop.querySelector('.moji-tip-input')).toBeNull()

    const manual = Array.from(pop.querySelectorAll<HTMLButtonElement>('.moji-tip-action')).find((b) =>
      b.textContent?.includes('手动释义'),
    )!
    act(() => manual.click())
    const draft = pop.querySelector<HTMLTextAreaElement>('.moji-tip-draft')!
    expect(draft).not.toBeNull()
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      setter.call(draft, '手写一条')
      draft.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const save = Array.from(pop.querySelectorAll<HTMLButtonElement>('.moji-tip-edit-btn')).find((b) =>
      b.textContent?.includes('保存'),
    )!
    act(() => save.click())
    expect(onSaveGloss).toHaveBeenCalledWith(expect.objectContaining({ body: '手写一条' }))
    act(() => root.unmount())
    container.remove()
  })
})

afterEach(() => {
  document.body.innerHTML = ''
})
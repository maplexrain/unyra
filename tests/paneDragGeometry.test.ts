// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'

import {
  clearPaneGeometry,
  collectPaneGeometry,
  flushPendingPaneGeometry,
  handBackPaneGeometry,
  paintPaneGeometry,
} from '../src/components/learn/workspace/paneDragGeometry'

/** The five consumption points that must move together when dragging the width (one-to-one with workspace.css geometry rules) */
function mountBox(): void {
  document.body.innerHTML = `
    <div id="box" data-doc-split style="--moji-pane-left: 54%">
      <div id="strip" data-doc-pane-strip style="left: var(--moji-pane-left)"></div>
      <div id="grab" data-doc-pane-grab style="left: calc(var(--moji-pane-left) - 0.1875rem)"></div>
      <div id="right" data-doc-right></div>
      <div id="flex" data-doc-right-flex></div>
      <div id="float" data-doc-float></div>
      <div id="left" data-doc-left></div>
    </div>
  `
}

const el = (id: string): HTMLElement => document.getElementById(id) as HTMLElement

function geom() {
  return collectPaneGeometry(el('box'), el('strip'), el('grab'))
}

const nextFrame = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve())
  })

beforeEach(mountBox)

describe('拖宽几何直接写元素，不经过继承变量', () => {
  it('一次写入覆盖全部消费点，且都带 important 压过样式表', () => {
    paintPaneGeometry(geom(), '42%')

    expect(el('strip').style.getPropertyValue('left')).toBe('42%')
    expect(el('strip').style.getPropertyPriority('left')).toBe('important')
    expect(el('grab').style.getPropertyValue('left')).toBe('calc(42% - 0.1875rem)')
    expect(el('right').style.getPropertyValue('left')).toBe('42%')
    expect(el('flex').style.getPropertyValue('margin-left')).toBe('42%')
    expect(el('float').style.getPropertyValue('left')).toBe('calc(42% + 0.75rem)')
    expect(el('left').style.getPropertyValue('right')).toBe('calc(100% - 42%)')

    // Key point: that inherited attribute is untouched throughout
    expect(el('box').getAttribute('style')).toBe('--moji-pane-left: 54%')
  })

  it('连着拖多帧只改这些元素的值，不累积别的残留', () => {
    paintPaneGeometry(geom(), '60%')
    paintPaneGeometry(geom(), '51.5%')
    expect(el('right').style.getPropertyValue('left')).toBe('51.5%')
    expect(el('right').style.length).toBe(1)
  })

  it('收尾是「还原」而不是「删除」：React 写的那两条 left 必须还在', () => {
    const g = geom()
    paintPaneGeometry(g, '42%')
    clearPaneGeometry(g)

    // If the tab strip had only the className right-0, the whole strip would snap to the window's far right (the actual 2026-12-04 bug)
    expect(el('strip').style.getPropertyValue('left')).toBe('var(--moji-pane-left)')
    expect(el('grab').style.getPropertyValue('left')).toBe(
      'calc(var(--moji-pane-left) - 0.1875rem)',
    )
    // Elements that had no hand-written geometry return to a clean state (geometry handed back to the CSS variable)
    for (const id of ['right', 'flex', 'float', 'left']) {
      expect(el(id).getAttribute('style') ?? '').not.toContain('42%')
    }
    expect(el('right').style.getPropertyValue('left')).toBe('')
    expect(el('strip').style.getPropertyPriority('left')).toBe('')
  })

  it('已从文档里摘掉的元素不会在收尾时炸掉', () => {
    const g = geom()
    paintPaneGeometry(g, '42%')
    el('float').remove()
    expect(() => clearPaneGeometry(g)).not.toThrow()
  })
})

describe('松手后交还几何权的时机', () => {
  it('变量先追上新值，才还原 inline', async () => {
    const box = el('box')
    const g = geom()
    paintPaneGeometry(g, '42%')

    handBackPaneGeometry(box, g, '42%')
    // First rAF: the variable is still 54%, so no restore yet (otherwise it would jump back to the old width)
    await nextFrame()
    expect(el('right').style.getPropertyValue('left')).toBe('42%')

    // After React commits, the variable is written to the same value → restore next frame
    box.style.setProperty('--moji-pane-left', '42%')
    await nextFrame()
    await nextFrame()
    expect(el('right').style.getPropertyValue('left')).toBe('')
    expect(el('strip').style.getPropertyValue('left')).toBe('var(--moji-pane-left)')
  })

  it('上一次还没还原完就再次按下：先结清，别把中间宽度当成原值存下来', async () => {
    const box = el('box')
    const g = geom()
    paintPaneGeometry(g, '42%')
    handBackPaneGeometry(box, g, '42%')
    flushPendingPaneGeometry(box)
    expect(el('right').style.getPropertyValue('left')).toBe('')
    // Collect after settling, so the original value is the clean CSS-variable form
    expect(el('strip').style.getPropertyValue('left')).toBe('var(--moji-pane-left)')
    const again = collectPaneGeometry(box, el('strip'), el('grab'))
    paintPaneGeometry(again, '30%')
    clearPaneGeometry(again)
    expect(el('right').style.getPropertyValue('left')).toBe('')
    expect(el('strip').style.getPropertyValue('left')).toBe('var(--moji-pane-left)')
  })

  it('变量一直没追上也不会无限等（最多 30 帧后照样还原）', async () => {
    const g = geom()
    paintPaneGeometry(g, '42%')
    handBackPaneGeometry(el('box'), g, '42%')
    for (let i = 0; i < 32; i++) await nextFrame()
    expect(el('right').style.getPropertyValue('left')).toBe('')
    expect(el('strip').style.getPropertyValue('left')).toBe('var(--moji-pane-left)')
  })
})

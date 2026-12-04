// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'

import {
  clearPaneGeometry,
  collectPaneGeometry,
  flushPendingPaneGeometry,
  handBackPaneGeometry,
  paintPaneGeometry,
} from '../src/components/learn/workspace/paneDragGeometry'

/** 拖宽时真正要跟着动的五个消费点（与 workspace.css 的几何规则一一对应） */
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

    // 关键：全程不动那个继承属性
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

    // 页签条只剩 className 的 right-0 的话会整条贴到窗口最右边（2026-12-04 的实际 bug）
    expect(el('strip').style.getPropertyValue('left')).toBe('var(--moji-pane-left)')
    expect(el('grab').style.getPropertyValue('left')).toBe(
      'calc(var(--moji-pane-left) - 0.1875rem)',
    )
    // 原本没有手写几何的元素则回到干净状态（几何交还给 CSS 变量）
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
    // 第一次 rAF：变量还是 54%，不许还原（否则会跳回旧宽度）
    await nextFrame()
    expect(el('right').style.getPropertyValue('left')).toBe('42%')

    // React 提交后把变量写成同一个值 → 下一帧还原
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
    // 结清之后再收集，原值就是干净的 CSS 变量写法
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

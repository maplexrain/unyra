/**
 * The **placeholder height** for function plots (see plotReserve in lib/markdown).
 *
 * Why this deserves a case: the moment the plot appears it inserts several hundred pixels into the
 * body (max width 720 → 446px), and it is drawn later (idle time + dynamic import of the plotting
 * library). If this height is not reserved during the placeholder period, the body grows taller
 * all at once when the plot fills in, which makes outline jump targets "one click does nothing,
 * must click several times". This case pins that reservation line — without it, that UI symptom
 * returns exactly as before.
 */
import { describe, expect, it, vi } from 'vitest'

// DOMPurify.sanitize in renderNote needs a document (absent under node): swap in a passthrough
vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }))

import { renderNote } from '../src/lib/markdown'

/** One plot fence: backticks are in a constant so this source itself does not truncate the fence */
const FENCE = '```'
const fence = (json: string): string => FENCE + 'plot\n' + json + '\n' + FENCE

describe('函数图像的占位高度', () => {
  it('没写 height：按绘制比例留（宽 : 高 = 1 : 0.62）', () => {
    const html = renderNote(fence('{ "data": [{ "fn": "x^2" }] }'))
    expect(html).toContain('class="moji-plot-stage"')
    expect(html).toContain('aspect-ratio:1/0.62')
    expect(html).toContain('data-plot=')
  })

  it('写了 height：按那个像素高度留，比例就不用了', () => {
    const html = renderNote(fence('{ "height": 320, "data": [{ "fn": "sin(x)" }] }'))
    expect(html).toContain('min-height:320px')
    expect(html).not.toContain('aspect-ratio')
  })

  it('JSON 读不出来：不留高度（错误卡片自己撑开），也不写出坏属性', () => {
    const html = renderNote(fence('{ 这不是 JSON'))
    expect(html).toContain('class="moji-plot"')
    expect(html).toContain('moji-plot-stage')
    expect(html).not.toContain('aspect-ratio')
    expect(html).not.toContain('min-height')
  })
})

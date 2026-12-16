// @vitest-environment happy-dom
/**
 * Plain-text preview is a browse surface too: binding, marks and selection all use the same
 * content-surface/browse-layer path as Markdown previews.
 */
import { describe, expect, it } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Annotation } from '../src/learn/types'
import { PlainDocPreview } from '../src/components/learn/browse/PlainDocPreview'
import { browseSelectionAt } from '../src/lib/browse'
import { docSelection } from '../src/lib/contentSurface'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

describe('PlainDocPreview browse surface', () => {
  it('binds plain text into browse elements, renders marks and supports selection', () => {
    const text = '第一行\n第二行 连续 文本'
    const start = text.indexOf('连续')
    const annotations: Annotation[] = [
      {
        id: 'a1',
        term: '连续',
        body: '',
        kind: 'note',
        anchor: {
          type: 'browse',
          scope: 'plain',
          start: text.indexOf('连续'),
          end: text.indexOf('连续') + 2,
          quote: '连续',
          locator: { type: 'doc', start, end: start + 2 },
        },
      },
    ]
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(React.createElement(PlainDocPreview, { text, annotations }))
    })
    const pre = host.querySelector('pre.doc-plain-preview') as HTMLElement
    expect(pre.getAttribute('data-browse-layer')).toBe('1')
    expect(host.querySelector('.moji-anno')?.textContent).toBe('连续')

    const textNode = pre.lastChild as Text
    const range = document.createRange()
    const at = textNode.data.indexOf('文本')
    range.setStart(textNode, at)
    range.setEnd(textNode, at + 2)
    const selection = browseSelectionAt(pre, range, {}, { scope: 'plain', kind: 'plain' })
    expect(selection?.term).toBe('文本')
    expect(selection?.anchor.type).toBe('browse')

    const menu = docSelection(pre, range, text, { caretX: 1, caretY: 2 })
    expect(menu?.anchor).toMatchObject({
      type: 'browse',
      quote: '文本',
      locator: { type: 'doc' },
    })

    act(() => root.unmount())
    host.remove()
  })
})
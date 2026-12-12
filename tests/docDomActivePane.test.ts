// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { docBodyOf } from '../src/lib/docDom'

describe('文档区当前正文片', () => {
  it('idle 片仍留在 DOM 里时，只返回 active 片', () => {
    const area = document.createElement('div')
    area.dataset.docArea = 'g1'
    area.innerHTML =
      '<div data-doc-pane="idle"><span>旧文档</span></div>' +
      '<div data-doc-pane="active"><span>眼前文档</span></div>'
    document.body.appendChild(area)

    const body = docBodyOf('g1')
    expect(body?.dataset.docPane).toBe('active')
    expect(body?.textContent).toContain('眼前文档')

    area.remove()
  })
})

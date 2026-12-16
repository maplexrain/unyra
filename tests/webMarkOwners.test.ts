/** @vitest-environment happy-dom */
/**
 * Multiple owners coexist: builtin annotations and plugin annotations (plugin:<uuid>) each occupy
 * one layer. On each repaint a layer unwraps only the spans it wrapped last round; it must not wipe
 * another's — this is the precondition for in-page marks to work in plugins.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildPaintScript, type WebAnnotSpec } from '../shared/webMarks'

const TEXT = 'alpha 是第一个词，beta 是第二个词，alpha 又出现一次。'

beforeEach(() => {
  document.body.innerHTML = `<main><p id="p">${TEXT}</p></main>`
})

afterEach(() => {
  document.body.innerHTML = ''
})

function paint(annots: WebAnnotSpec[], owner: string): void {
  new Function(buildPaintScript(annots, { dark: false, owner }))()
}

const spanOf = (term: string): HTMLElement[] =>
  Array.from(document.querySelectorAll<HTMLElement>(`span[data-unyra-mark][data-unyra-owner]`)).filter(
    (el) => el.textContent === term,
  )

describe('多 owner 页内标注', () => {
  it('两层各画各的，span 上带各自的 owner', () => {
    paint([{ term: 'alpha', body: '内置注解', kind: 'note', owner: 'builtin', id: 'a1' }], 'builtin')
    paint([{ term: 'beta', body: '插件释义', kind: 'note', owner: 'plugin:x', id: 'm1' }], 'plugin:x')
    expect(spanOf('alpha')).toHaveLength(1)
    expect(spanOf('alpha')[0].dataset.unyraOwner).toBe('builtin')
    expect(spanOf('beta')).toHaveLength(1)
    expect(spanOf('beta')[0].dataset.unyraOwner).toBe('plugin:x')
    expect(spanOf('beta')[0].dataset.unyraMarkId).toBe('m1')
  })

  it('两层标同一处：插件层能嵌进内置层的 span 里，互不覆盖', () => {
    paint([{ term: 'alpha', body: '内置注解', kind: 'note', owner: 'builtin', id: 'a1' }], 'builtin')
    paint([{ term: 'alpha', body: '插件释义', kind: 'note', owner: 'plugin:x', id: 'm1' }], 'plugin:x')
    expect(spanOf('alpha')).toHaveLength(2)
    expect(new Set(spanOf('alpha').map((el) => el.dataset.unyraOwner))).toEqual(new Set(['builtin', 'plugin:x']))
    expect(document.getElementById('p')!.textContent).toBe(TEXT)
  })

  it('内置层清空后插件层还在（反之亦然）', () => {
    paint([{ term: 'alpha', body: '', kind: 'note', owner: 'builtin', id: 'a1' }], 'builtin')
    paint([{ term: 'beta', body: '插件', kind: 'note', owner: 'plugin:x', id: 'm1' }], 'plugin:x')
    paint([], 'builtin')
    expect(spanOf('alpha')).toHaveLength(0)
    expect(spanOf('beta')).toHaveLength(1)
    paint([], 'plugin:x')
    expect(spanOf('beta')).toHaveLength(0)
    expect(document.getElementById('p')!.textContent).toBe(TEXT)
  })

  it('插件层重画不会叠加：同一词条两次 paint 仍只有一层 span', () => {
    const spec: WebAnnotSpec = { term: 'alpha', body: 'v1', kind: 'note', owner: 'plugin:x', id: 'm1' }
    paint([spec], 'plugin:x')
    paint([{ ...spec, body: 'v2' }], 'plugin:x')
    expect(spanOf('alpha')).toHaveLength(1)
    expect(document.querySelectorAll('span[data-unyra-mark]')).toHaveLength(1)
    expect(spanOf('alpha')[0].textContent).toBe('alpha')
  })
})

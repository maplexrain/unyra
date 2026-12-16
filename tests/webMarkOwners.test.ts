/** @vitest-environment happy-dom */
/**
 * Multiple owners coexist: builtin annotations and plugin annotations (plugin:<uuid>) each occupy
 * one CSS highlight layer (no DOM wrappers). On each repaint a layer replaces only its own
 * highlight entries / style / pointer listeners; it must not wipe another's — this is the
 * precondition for in-page marks to work in plugins.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildPaintScript, type WebAnnotSpec } from '../shared/webMarks'

class FakeHighlight extends Set<Range> {}
let registry: Map<string, FakeHighlight>

const TEXT = 'alpha 是第一个词，beta 是第二个词，alpha 又出现一次。'

function installHighlightPolyfill(): void {
  registry = new Map()
  ;(globalThis as any).Highlight = FakeHighlight
  Object.defineProperty(globalThis, 'CSS', { value: { highlights: registry }, configurable: true, writable: true })
  const w = window as unknown as Record<string, unknown>
  delete w.__unyraMarksOff
  delete w.__unyraHlLayers
  delete w.__unyraLayerHits
  delete w.__unyraMarkAtPoint
}

beforeEach(() => {
  document.body.innerHTML = `<main><p id="p">${TEXT}</p></main>`
  document.head.innerHTML = ''
  installHighlightPolyfill()
})

afterEach(() => {
  const w = window as unknown as Record<string, unknown>
  const offs = w.__unyraMarksOff as Record<string, () => void> | undefined
  if (offs) for (const fn of Object.values(offs)) { try { fn() } catch {} }
  delete w.__unyraMarksOff
  delete w.__unyraHlLayers
  delete w.__unyraLayerHits
  delete w.__unyraMarkAtPoint
  registry.clear()
  document.head.innerHTML = ''
  document.body.innerHTML = ''
})

function paint(annots: WebAnnotSpec[], owner: string): void {
  new Function(buildPaintScript(annots, { dark: false, owner }))()
}

function layerRanges(owner: string): Range[] {
  const id = (window as unknown as { __unyraHlLayers?: { layerIds?: Record<string, string> } }).__unyraHlLayers?.layerIds?.[owner]
  if (!id) return []
  const out: Range[] = []
  for (const [name, hl] of registry) {
    if (!name.startsWith(`unyra-${id}-`)) continue
    for (const r of hl) out.push(r)
  }
  return out
}

const rangeTexts = (owner: string): string[] => layerRanges(owner).map((r) => r.toString())

describe('多 owner 页内标注', () => {
  it('两层各画各的，各用各的 CSS highlight 与样式，不改页面 DOM', () => {
    paint([{ term: 'alpha', body: '内置注解', kind: 'note', owner: 'builtin', id: 'a1' }], 'builtin')
    paint([{ term: 'beta', body: '插件释义', kind: 'note', owner: 'plugin:x', id: 'm1' }], 'plugin:x')
    expect(rangeTexts('builtin')).toEqual(['alpha'])
    expect(rangeTexts('plugin:x')).toEqual(['beta'])
    expect(document.querySelector('[data-unyra-hl-style="builtin"]')).not.toBeNull()
    expect(document.querySelector('[data-unyra-hl-style="plugin:x"]')).not.toBeNull()
    expect(document.querySelectorAll('span[data-unyra-mark]')).toHaveLength(0)
    expect(document.getElementById('p')!.textContent).toBe(TEXT)
  })

  it('两层标同一处：各留一层高亮互不覆盖，DOM 仍只有纯文字', () => {
    paint([{ term: 'alpha', body: '内置注解', kind: 'note', owner: 'builtin', id: 'a1' }], 'builtin')
    paint([{ term: 'alpha', body: '插件释义', kind: 'note', owner: 'plugin:x', id: 'm1' }], 'plugin:x')
    expect(rangeTexts('builtin')).toEqual(['alpha'])
    expect(rangeTexts('plugin:x')).toEqual(['alpha'])
    expect(registry.size).toBe(2)
    expect(document.getElementById('p')!.innerHTML).toBe(TEXT)
  })

  it('内置层清空后插件层还在（反之亦然）', () => {
    paint([{ term: 'alpha', body: '', kind: 'note', owner: 'builtin', id: 'a1' }], 'builtin')
    paint([{ term: 'beta', body: '插件', kind: 'note', owner: 'plugin:x', id: 'm1' }], 'plugin:x')
    paint([], 'builtin')
    expect(rangeTexts('builtin')).toEqual([])
    expect(document.querySelector('[data-unyra-hl-style="builtin"]')).toBeNull()
    expect(rangeTexts('plugin:x')).toEqual(['beta'])

    paint([], 'plugin:x')
    expect(rangeTexts('plugin:x')).toEqual([])
    expect(document.querySelector('[data-unyra-hl-style="plugin:x"]')).toBeNull()
    expect(registry.size).toBe(0)
    expect(document.getElementById('p')!.textContent).toBe(TEXT)
  })

  it('插件层重画不会叠加：同一词条两次 paint 仍只有一条 Range 与一个样式', () => {
    const spec: WebAnnotSpec = { term: 'alpha', body: 'v1', kind: 'note', owner: 'plugin:x', id: 'm1' }
    paint([spec], 'plugin:x')
    paint([{ ...spec, body: 'v2' }], 'plugin:x')
    expect(rangeTexts('plugin:x')).toEqual(['alpha'])
    expect(document.querySelectorAll('style[data-unyra-hl-style="plugin:x"]')).toHaveLength(1)
    expect(document.getElementById('p')!.textContent).toBe(TEXT)
  })
})
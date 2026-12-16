// @vitest-environment happy-dom
/**
 * Host browse surfaces (PPTX / DOCX preview / EPUB chapters / HTML) all ride one hook; this
 * pins the shared path: DOM binding, mark hydration, incremental annotation patch and shared
 * menu action persistence without any format-specific reader.
 */
import { describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Annotation, AnnotationAnchor } from '../src/learn/types'
import { browseSurfaceSelection } from '../src/lib/contentSurface'
import { useBrowseSurface } from '../src/components/learn/browse/useBrowseSurface'
import type { SurfaceAnnotationStore } from '../src/components/learn/surface/useSurfaceSelection'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

function makeAnnotation(id: string, start: number, end: number, body: string): Annotation {
  const anchor: AnnotationAnchor = { type: 'browse', scope: 'pptx', start, end, quote: '连续' }
  return { id, term: '连续', body, kind: 'note', anchor }
}

function mountHost(initial: Annotation[]) {
  const saved: any[] = []
  const store: SurfaceAnnotationStore = {
    annotations: initial,
    save: (input) => saved.push(input),
    remove: vi.fn(),
    update: vi.fn(),
  }
  let currentSelection: ReturnType<typeof useBrowseSurface> | null = null
  function Host({ annotations }: { annotations: Annotation[] }) {
    const rootRef = React.useRef<HTMLDivElement | null>(null)
    const selection = useBrowseSurface({
      rootRef,
      scope: 'pptx',
      kind: 'pptx',
      annotations,
      store: { ...store, annotations },
      onToast: () => {},
    })
    currentSelection = selection
    return (
      <div>
        <div ref={rootRef} data-testid="host">
          <p>第一页 连续 文本</p>
        </div>
        {selection.overlay}
      </div>
    )
  }
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  act(() => root.render(<Host annotations={initial} />))
  return {
    container,
    api: () => currentSelection!,
    saved,
    rerender: (next: Annotation[]) => act(() => root.render(<Host annotations={next} />)),
    cleanup: () => {
      act(() => root.unmount())
      container.remove()
    },
  }
}

describe('useBrowseSurface on host DOM', () => {
  it('binds the rendered DOM and hydrates browse marks incrementally', () => {
    const host = mountHost([makeAnnotation('a1', 4, 6, '首个释义')])
    const root = host.container.querySelector('[data-testid="host"]') as HTMLElement
    expect(root.getAttribute('data-browse-layer')).toBe('1')
    expect(root.getAttribute('data-browse-scope')).toBe('pptx')
    const mark = host.container.querySelector('.moji-anno') as HTMLElement
    expect(mark.textContent).toBe('连续')
    expect(mark.dataset.annoId).toBe('a1')

    const next = [{ ...makeAnnotation('a1', 4, 6, '更新后的释义') }]
    host.rerender(next)
    const spans = host.container.querySelectorAll('.moji-anno')
    expect(spans).toHaveLength(1)
    expect((spans[0] as HTMLElement).dataset.anno).toBe('更新后的释义')
    host.cleanup()
  })

  it('reads selection through browseSurfaceSelection and persists via the shared action semantics', () => {
    const store = {
      annotations: [] as Annotation[],
      save: vi.fn(),
      remove: vi.fn(),
      update: vi.fn(),
    }
    let captured: ReturnType<typeof useBrowseSurface> | null = null
    function Host() {
      const rootRef = React.useRef<HTMLDivElement | null>(null)
      const selection = useBrowseSurface({
        rootRef,
        scope: 'pptx',
        kind: 'pptx',
        annotations: store.annotations,
        store,
        onToast: () => {},
      })
      captured = selection
      return (
        <div>
          <div ref={rootRef}>
            <p>第一页 连续 文本</p>
          </div>
          {selection.overlay}
        </div>
      )
    }
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    act(() => root.render(<Host />))
    const p = container.querySelector('p')!
    const range = document.createRange()
    range.setStart(p.firstChild!, 4)
    range.setEnd(p.firstChild!, 6)
    const selection = browseSurfaceSelection(p.parentElement as HTMLElement, range, {}, { scope: 'pptx', kind: 'pptx' })
    expect(selection?.term).toBe('连续')
    expect(selection?.anchor).toMatchObject({ type: 'browse', scope: 'pptx', start: 4, end: 6 })
    act(() => captured!.openMenu(selection!))
    const markBtn = container.querySelector('button[data-hotkey="3"]') as HTMLButtonElement
    expect(markBtn).not.toBeNull()
    act(() => markBtn.click())
    expect(store.save).toHaveBeenCalledTimes(1)
    expect(store.save.mock.calls[0]![0]).toMatchObject({
      term: '连续',
      body: '',
      anchor: { type: 'browse', scope: 'pptx', quote: '连续' },
    })
    act(() => root.unmount())
    container.remove()
  })
})
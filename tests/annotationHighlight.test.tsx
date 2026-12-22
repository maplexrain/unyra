// @vitest-environment happy-dom
/**
 * 划词标记颜色：
 * - 数据模型：theme 不落库、显式颜色规范化与 CSS/序列化；
 * - GlossPanel 一/二级顶部颜色行与只读/三级隐藏；
 * - 划词菜单“标记”悬停二级调色板：快捷新建 / 改色，不打开释义面板；
 * - PDF 菜单透传颜色选项；网页涂色脚本按颜色分组并输出对应 ::highlight 规则。
 */
import React, { act, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  HIGHLIGHT_COLORS,
  highlightBackgroundCss,
  normalizeHighlightColor,
} from '../shared/annotationHighlights'
import {
  annotationHighlightOf,
  styleForHighlight,
  withAnnotationHighlight,
} from '../src/learn/annotationHighlight'
import {
  annotationCss,
  annotationHighlightCss,
  normalizeAnnotationStyle,
  parseStyle,
  serializeStyle,
} from '../src/lib/annotationStyle'
import { buildPaintScript, sanitizeWebAnnots, type WebAnnotSpec } from '../shared/webMarks'
import { GlossPanel } from '../src/components/learn/note/GlossPanel'
import { PdfSelectionMenu, type PdfSelection } from '../src/components/learn/pdf/PdfSelectionMenu'
import {
  useSurfaceSelection,
  type SurfaceAnnotationStore,
} from '../src/components/learn/surface/useSurfaceSelection'
import type { SurfaceSelection } from '../src/lib/contentSurface'
import { createAnnotation, createGloss } from '../src/learn/annotationModel'
import type { Annotation } from '../src/learn/types'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

function hover(el: Element) {
  act(() => {
    el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
  })
}

describe('划词高亮颜色数据模型', () => {
  it('theme / 非法值不落库，显式颜色规范化保留', () => {
    expect(HIGHLIGHT_COLORS.length).toBe(14)
    expect(new Set(HIGHLIGHT_COLORS.map((c) => c.key)).size).toBe(14)
    expect(normalizeHighlightColor('theme')).toBeUndefined()
    expect(normalizeHighlightColor('nope')).toBeUndefined()
    expect(normalizeHighlightColor('rose')).toBe('rose')
    expect(normalizeHighlightColor('teal')).toBe('teal')
    expect(styleForHighlight('theme')).toBeUndefined()
    expect(styleForHighlight('sky')).toEqual({ highlight: 'sky' })
  })

  it('withAnnotationHighlight 保留其它样式；切回 theme 删除 highlight 与空 style', () => {
    const base = { id: 'a1', style: { fg: 'seal' as const } }
    const colored = withAnnotationHighlight(base, 'amber')
    expect(colored.style).toEqual({ fg: 'seal', highlight: 'amber' })
    expect(annotationHighlightOf(colored)).toBe('amber')
    const reset = withAnnotationHighlight(colored, 'theme')
    expect(reset.style).toEqual({ fg: 'seal' })
    const bare = withAnnotationHighlight({ id: 'a2', style: { highlight: 'mint' as const } }, 'theme')
    expect('style' in bare).toBe(false)
    expect(annotationHighlightOf(bare)).toBe('theme')
  })

  it('annotationCss 显式颜色覆盖旧 bg；normalize/serialize/parse 往返一致', () => {
    const cs = annotationCss({ bg: 'seal', highlight: 'rose' })
    expect(cs.backgroundColor).toBe(highlightBackgroundCss('rose'))
    expect(cs.backgroundImage).toBe('none')
    expect(annotationHighlightCss({ highlight: 'sky' })).toEqual({
      backgroundColor: highlightBackgroundCss('sky'),
      backgroundImage: 'none',
    })
    expect(annotationHighlightCss({ highlight: 'theme' as never })).toEqual({})
    expect(normalizeAnnotationStyle({ highlight: 'theme', bold: true })).toEqual({ bold: true })
    const style = { fg: 'ink' as const, highlight: 'violet' as const }
    expect(parseStyle(serializeStyle(style))).toEqual(style)
  })
})

function mountGloss(props: Partial<React.ComponentProps<typeof GlossPanel>> = {}) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const defaults: React.ComponentProps<typeof GlossPanel> = {
    term: '连续',
    glosses: [createGloss({ id: 'g1', body: '已有释义', kind: 'word', source: 'manual' })],
    global: false,
    mode: 'browse',
    onSaveGloss: () => {},
    onDeleteGloss: () => {},
    onSetPrimary: () => {},
    onToggleGlobal: () => {},
    onSetHighlight: () => {},
    onFollowUp: () => {},
    onClose: () => {},
  }
  act(() => root.render(React.createElement(GlossPanel, { ...defaults, ...props })))
  return { container, cleanup: () => { act(() => root.unmount()); container.remove() } }
}

describe('GlossPanel 顶部颜色行', () => {
  it('一级、二级 tip 顶部显示颜色行，点击颜色回调对应 key', () => {
    const onSetHighlight = vi.fn()
    const { container, cleanup } = mountGloss({ initialLevel: 1, highlight: 'amber', onSetHighlight })
    const row = container.querySelector('[data-tip-highlight-row]')
    expect(row).not.toBeNull()
    expect(row!.querySelector('[data-highlight-color="amber"]')!.getAttribute('aria-pressed')).toBe('true')
    act(() => (container.querySelector('[data-highlight-color="rose"]') as HTMLButtonElement).click())
    expect(onSetHighlight).toHaveBeenCalledWith('rose')
    cleanup()

    const level2 = mountGloss({ initialLevel: 2, highlight: 'theme', onSetHighlight })
    expect(level2.container.querySelector('[data-tip-highlight-row]')).not.toBeNull()
    level2.cleanup()
  })

  it('只读或三级编辑页不显示颜色行', () => {
    const ro = mountGloss({ readOnly: true })
    expect(ro.container.querySelector('[data-tip-highlight-row]')).toBeNull()
    ro.cleanup()

    const edit = mountGloss({ initialLevel: 3 })
    expect(edit.container.querySelector('.moji-tip-panel')!.getAttribute('data-level')).toBe('3')
    expect(edit.container.querySelector('[data-tip-highlight-row]')).toBeNull()
    edit.cleanup()
  })
})

describe('划词菜单“标记”二级颜色菜单', () => {
  const apiRef: { current: ReturnType<typeof useSurfaceSelection> | null } = { current: null }

  function Harness({ store }: { store: SurfaceAnnotationStore }) {
    const rootRef = useRef<HTMLDivElement>(null)
    const surface = useSurfaceSelection({ rootRef, content: '连续函数在一点处的极限', store })
    useEffect(() => {
      apiRef.current = surface
    })
    return React.createElement(
      'div',
      null,
      React.createElement('div', { ref: rootRef, 'data-surface-root': '1' }, '连续函数在一点处的极限'),
      surface.overlay,
      surface.tipPanel,
    )
  }

  function baseSelection(patch: Partial<SurfaceSelection> = {}): SurfaceSelection {
    return {
      kind: 'doc',
      text: '连续',
      term: '连续',
      occurrence: 0,
      concept: true,
      loc: null,
      anchor: { type: 'term', term: '连续', occurrence: 0 },
      targets: [],
      hasMark: false,
      anchorTop: 100,
      anchorBottom: 120,
      anchorLeft: 40,
      caretX: 60,
      caretY: 120,
      ...patch,
    }
  }

  function mountSurface(annotations: Annotation[] = []) {
    const store: SurfaceAnnotationStore = { annotations, save: vi.fn(), remove: vi.fn(), update: vi.fn() }
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    act(() => root.render(React.createElement(Harness, { store })))
    return { container, store, cleanup: () => { act(() => root.unmount()); container.remove() } }
  }

  beforeEach(() => {
    apiRef.current = null
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('悬停标记项弹出调色板，点颜色直接新建彩色标记且不打开释义 tip', () => {
    const { container, store, cleanup } = mountSurface()
    act(() => apiRef.current!.openMenu(baseSelection()))
    const markBtn = container.querySelector('[data-hotkey="3"]')!
    expect(container.querySelector('[data-selection-submenu]')).toBeNull()
    hover(markBtn)
    const palette = container.querySelector('[data-selection-submenu]')
    expect(palette).not.toBeNull()
    expect(palette!.querySelectorAll('[data-highlight-color]')).toHaveLength(HIGHLIGHT_COLORS.length)
    act(() => (palette!.querySelector('[data-highlight-color="rose"]') as HTMLButtonElement).click())
    expect(store.save).toHaveBeenCalledWith(
      expect.objectContaining({ term: '连续', body: '', style: { highlight: 'rose' } }),
    )
    expect(container.querySelector('.moji-tip-panel')).toBeNull()
    cleanup()
  })

  it('已有标记时点颜色只改色，不新建也不打开 tip', () => {
    const existing = createAnnotation({
      id: 'a1',
      term: '连续',
      body: '',
      kind: 'note',
      anchor: { type: 'term', term: '连续', occurrence: 0 },
      style: { highlight: 'amber' },
    })
    const { container, store, cleanup } = mountSurface([existing])
    act(() =>
      apiRef.current!.openMenu(
        baseSelection({
          hasMark: true,
          targets: [{ id: 'a1', term: '连续', occurrence: 0, mark: true, hasBody: false }],
        }),
      ),
    )
    hover(container.querySelector('[data-hotkey="3"]')!)
    act(() =>
      (container.querySelector('[data-selection-submenu] [data-highlight-color="sky"]') as HTMLButtonElement).click(),
    )
    expect(store.update).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1', style: { highlight: 'sky' } }))
    expect(store.save).not.toHaveBeenCalled()
    expect(container.querySelector('.moji-tip-panel')).toBeNull()
    cleanup()
  })
})

describe('PDF 菜单与网页涂色', () => {
  it('PDF 菜单悬停“标记”显示颜色二级菜单并透传 highlight', () => {
    const sel: PdfSelection = { text: '选中的一段文字', pageNum: 1, rects: [], x: 20, y: 30 }
    const onAction = vi.fn()
    const onClose = vi.fn()
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    act(() =>
      root.render(
        React.createElement(PdfSelectionMenu, { open: true, selection: sel, marked: false, onClose, onAction }),
      ),
    )
    const markBtn = Array.from(document.querySelectorAll('button[role="menuitem"]')).find((b) =>
      b.textContent?.includes('标记'),
    )!
    hover(markBtn)
    expect(document.querySelector('[data-selection-submenu]')).not.toBeNull()
    act(() => (document.querySelector('[data-highlight-color="sky"]') as HTMLButtonElement).click())
    expect(onAction).toHaveBeenCalledWith(sel, false, 'mark', { highlight: 'sky' })
    expect(onClose).toHaveBeenCalled()
    act(() => root.unmount())
    container.remove()
  })

  it('网页涂色脚本按颜色分组注册 ::highlight，显式颜色写对应 rgba', () => {
    class FakeHighlight extends Set<Range> {}
    const registry = new Map<string, FakeHighlight>()
    ;(globalThis as any).Highlight = FakeHighlight
    Object.defineProperty(globalThis, 'CSS', { value: { highlights: registry }, configurable: true, writable: true })
    document.body.innerHTML = '<p id="p">连续函数与连续数列</p>'
    const annots: WebAnnotSpec[] = [
      { term: '连续', body: '', kind: 'note', occurrence: 0, highlight: 'amber' },
      { term: '连续', body: '', kind: 'note', occurrence: 1 },
    ]
    new Function(buildPaintScript(annots, { dark: false }))()
    const names = Array.from(registry.keys())
    expect(names.some((n) => n.endsWith('-mark-amber'))).toBe(true)
    expect(names.some((n) => /-mark$/.test(n))).toBe(true)
    const styleText = document.querySelector('style[data-unyra-hl-style="builtin"]')?.textContent ?? ''
    expect(styleText).toContain(highlightBackgroundCss('amber')!)
    expect(styleText).toContain('rgba(255,208,64,0.20)')
    const offs = (window as unknown as Record<string, unknown>).__unyraMarksOff as Record<string, () => void>
    offs.builtin?.()
  })

  it('sanitizeWebAnnots 保留合法 style.highlight 并去掉 theme/非法值', () => {
    const out = sanitizeWebAnnots([
      { term: '甲', body: '', kind: 'note', style: { highlight: 'rose' } },
      { term: '乙', body: '', kind: 'note', style: { highlight: 'theme' } },
      { term: '丙', body: '', kind: 'note', highlight: 'bad' },
    ])
    expect(out?.[0]).toMatchObject({ term: '甲', highlight: 'rose', style: { highlight: 'rose' } })
    expect(out?.[1]?.highlight).toBeUndefined()
    expect(out?.[2]?.highlight).toBeUndefined()
  })
})
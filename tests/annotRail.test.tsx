// @vitest-environment happy-dom
/**
 * 左侧工具栏的「注解统计」（2026-12-05 需求）与文档页「定位到标注」。
 *
 * 验三件事：
 * 1. 网页页签那条竖工具栏 40px，按钮上**不显示条数**；
 * 2. 鼠标经过按钮弹出 tip（不是满高面板）：列出全部标注，点条目＝定位、点垃圾桶＝删除，
 *    移开有 180ms 宽限才收起；文档页同样从 DocFloat 里那枚按钮悬停出同一张 tip；
 * 3. 文档里的定位能在同一词条出现多处时按 occurrence 挑对那一处，找不到就返回 false。
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { setLocale } from '../src/i18n'
import AnnotRail, { ANNOT_RAIL_W } from '../src/components/learn/AnnotRail'
import { AnnotStatsButton } from '../src/components/learn/AnnotStatsTip'
import DocFloat from '../src/components/learn/DocFloat'
import { setAnnotHost } from '../src/components/learn/annotStatsHost'
import { revealAnnotation } from '../src/lib/annotation/locate'
import type { Annotation } from '../src/learn/types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: ReturnType<typeof createRoot> | null = null

afterEach(() => {
  act(() => root?.unmount())
  root = null
  setAnnotHost(undefined)
  document.body.innerHTML = ''
  document.body.removeAttribute('style')
})

beforeAll(() => setLocale('zh'))

const ANNOTS: Annotation[] = [
  { term: '标记词', body: '', kind: 'note' },
  { term: '注解词', body: '这句要复习', kind: 'note' },
  { term: '了解词', body: '一句话释义', kind: 'understand' },
]

function render(ui: React.ReactElement): HTMLElement {
  const host = document.createElement('div')
  host.style.position = 'relative'
  host.style.height = '600px'
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root!.render(ui))
  return host
}

/** 按钮外面那层 relative 是 hover 的宿主。React 的 onMouseEnter/Leave 由 mouseover/mouseout 合成 */
function hover(host: HTMLElement): HTMLElement {
  const wrap = host.querySelector('button')!.parentElement as HTMLElement
  act(() => wrap.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body })))
  return wrap
}

function unhover(wrap: HTMLElement) {
  act(() => wrap.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })))
}

describe('注解统计：工具栏按钮 + 悬停 tip', () => {
  it('网页页签那条竖工具栏 40px，按钮是「注解统计」但**不带数字**', () => {
    const host = render(createElement(AnnotRail, { annotations: ANNOTS, onLocate: () => {}, onEdit: () => {}, onDelete: () => {} }))
    const rail = host.firstElementChild as HTMLElement
    expect(rail.style.width).toBe('40px')
    // 工具栏必须占住自己的一列，不能 absolute 浮在网页正文上
    expect(rail.className).toContain('shrink-0')
    expect(rail.className).not.toContain('absolute')
    expect(ANNOT_RAIL_W).toBe(40)
    const btn = rail.querySelector('button') as HTMLButtonElement
    expect(btn.title.startsWith('注解统计')).toBe(true)
    // 用户口径：按钮上不显示条数
    expect(btn.textContent?.trim()).toBe('')
    // 没悬停就没有 tip
    expect(host.textContent).not.toContain('这句要复习')
  })

  it('悬停弹出 tip：三条都在、不是满高面板；点条目定位、点垃圾桶删除', () => {
    const onLocate = vi.fn()
    const onEdit = vi.fn()
    const onDelete = vi.fn()
    const host = render(createElement(AnnotRail, { annotations: ANNOTS, onLocate, onEdit, onDelete }))

    hover(host)
    const tip = host.querySelector('[data-annot-tip]') as HTMLElement
    expect(tip).toBeTruthy()
    // 悬浮卡片：贴在按钮右边、宽度 300，而不是一条 absolute top-0 bottom-0 的面板
    expect(tip.className).toContain('left-full')
    expect(tip.className).toContain('w-[300px]')
    expect(tip.className).not.toContain('bottom-0')
    expect(tip.textContent).toContain('共 3 条')
    // 按类型分 tab：默认停在第一条有内容的「标记」，不会把三种混在一张列表里
    const tabs = Array.from(tip.querySelectorAll<HTMLButtonElement>('.annot-tab'))
    expect(tabs.map((b) => b.textContent)).toEqual(['标记1', '注解1', '了解1'])
    expect(tip.textContent).toContain('标记词')
    expect(tip.textContent).not.toContain('这句要复习')

    act(() => tabs.find((b) => (b.textContent ?? '').startsWith('注解'))!.click())
    expect(tip.textContent).toContain('这句要复习')
    expect(tip.textContent).not.toContain('标记词')

    const row = Array.from(tip.querySelectorAll('button')).find((b) => (b.textContent ?? '').includes('注解词'))!
    act(() => row.click())
    expect(onLocate).toHaveBeenCalledTimes(1)
    expect(onLocate.mock.calls[0][0].term).toBe('注解词')

    const del = row.parentElement!.querySelector('button[title="删除这一条"]') as HTMLButtonElement
    act(() => del.click())
    expect(onDelete).toHaveBeenCalledTimes(1)
    expect(onDelete.mock.calls[0][0].term).toBe('注解词')

    const edit = row.parentElement!.querySelector('button[title="修改注解"]') as HTMLButtonElement
    act(() => edit.click())
    expect(onEdit).toHaveBeenCalledTimes(1)
    expect(onEdit.mock.calls[0][0].term).toBe('注解词')
  })

  it('注解正文按 Markdown / LaTeX 渲染，不把源码原样塞进 tip', () => {
    const annotations: Annotation[] = [
      { term: '公式', body: '**粗体** 与 $x^2 + y^2$', kind: 'note' },
    ]
    const host = render(createElement(AnnotRail, { annotations, onLocate: () => {}, onEdit: () => {}, onDelete: () => {} }))
    hover(host)
    const tip = host.querySelector('[data-annot-tip]') as HTMLElement
    expect(tip.querySelector('strong')?.textContent).toBe('粗体')
    expect(tip.querySelector('.katex')).toBeTruthy()
    expect(tip.textContent).not.toContain('$x^2')
  })

  it('移开 480ms 内不收起（从按钮挪到卡片上不该断），过了才收', () => {
    vi.useFakeTimers()
    const host = render(createElement(AnnotRail, { annotations: ANNOTS, onLocate: () => {}, onEdit: () => {}, onDelete: () => {} }))
    const wrap = hover(host)
    expect(host.querySelector('[data-annot-tip]')).toBeTruthy()

    act(() => unhover(wrap))
    act(() => vi.advanceTimersByTime(300))
    expect(host.querySelector('[data-annot-tip]')).toBeTruthy()
    act(() => vi.advanceTimersByTime(300))
    expect(host.querySelector('[data-annot-tip]')).toBeNull()
    vi.useRealTimers()
  })

  it('一条都没有时 tip 里给空态文案', () => {
    const host = render(createElement(AnnotRail, { annotations: [], onLocate: () => {}, onEdit: () => {}, onDelete: () => {} }))
    hover(host)
    const tip = host.querySelector('[data-annot-tip]') as HTMLElement
    expect(tip.textContent).toContain('这一页还没有标记')
  })

  it('拓扑卡入口显示条数；同样按类型 tab、无删除、可修改，条目 hover 带释义', () => {
    const onEdit = vi.fn()
    const host = render(
      createElement(AnnotStatsButton, {
        annotations: ANNOTS,
        onLocate: () => {},
        onEdit,
        variant: 'card',
      }),
    )
    const btn = host.querySelector('button') as HTMLButtonElement
    expect(btn.textContent?.trim()).toBe('3')

    hover(host)
    const tip = host.querySelector('[data-annot-tip]') as HTMLElement
    const tabs = Array.from(tip.querySelectorAll<HTMLButtonElement>('.annot-tab'))
    expect(tabs.map((b) => b.textContent)).toEqual(['标记1', '注解1', '了解1'])
    act(() => tabs.find((b) => (b.textContent ?? '').startsWith('注解'))!.click())
    expect(tip.textContent).toContain('这句要复习')
    const row = Array.from(tip.querySelectorAll('button')).find((b) => (b.textContent ?? '').includes('注解词'))!
    expect(row.querySelector('.annot-kind-chip')).toBeNull()
    expect(tip.querySelector('button[title="删除这一条"]')).toBeNull()
    expect(row.getAttribute('title')).toContain('这句要复习')

    const edit = row.parentElement!.querySelector('button[title="修改注解"]') as HTMLButtonElement
    act(() => edit.click())
    expect(onEdit).toHaveBeenCalledTimes(1)
    expect(onEdit.mock.calls[0][0].term).toBe('注解词')
  })
})

describe('文档页：入口挂在本来就有的工具条上，出同一张 tip', () => {  it('DocFloat 里那枚按钮悬停出 tip（不另起一列、不弹满高面板）', () => {
    const onLocate = vi.fn()
    act(() =>
      setAnnotHost({
        annotations: ANNOTS,
        onLocate,
        onEdit: () => {},
        onDelete: () => {},
      }),
    )
    const host = render(createElement(DocFloat, { view: 'preview', previewable: true, onSwitchView: () => {} }))
    const btn = Array.from(host.querySelectorAll('button')).find((b) => (b.title ?? '').startsWith('注解统计'))!
    expect(btn).toBeTruthy()
    expect(btn.textContent?.trim()).toBe('')

    act(() =>
      (btn.parentElement as HTMLElement).dispatchEvent(
        new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }),
      ),
    )
    const tip = host.querySelector('[data-annot-tip]') as HTMLElement
    const tabs = Array.from(tip.querySelectorAll<HTMLButtonElement>('.annot-tab'))
    act(() => tabs.find((b) => (b.textContent ?? '').startsWith('注解'))!.click())
    expect(tip.textContent).toContain('注解词')
    const row = Array.from(tip.querySelectorAll('button')).find((b) => (b.textContent ?? '').includes('注解词'))!
    act(() => row.click())
    expect(onLocate).toHaveBeenCalledTimes(1)
  })

  it('本地文件没有学习节点（host 未注册）：不出这枚按钮', () => {
    const host = render(createElement(DocFloat, { view: 'preview', previewable: true, onSwitchView: () => {} }))
    expect(Array.from(host.querySelectorAll('button')).some((b) => (b.title ?? '').startsWith('注解统计'))).toBe(false)
  })
})

describe('文档页定位到标注', () => {
  function body(): HTMLElement {
    const el = document.createElement('div')
    el.innerHTML = [
      '<p>前文 <span class="moji-anno" data-anno-term="技术">技术</span><span class="moji-anno" data-anno-term="技术">段</span> 后文</p>',
      '<p>另一段 <span class="moji-anno" data-anno-term="技术">技术段</span> 收尾</p>',
    ].join('')
    document.body.appendChild(el)
    return el
  }

  it('同一个词被拆成两个相邻 span 算同一处，按 occurrence 挑第二处', () => {
    const root = body()
    const seen: Element[] = []
    // happy-dom 没有实现 scrollIntoView：就地补一个探针，顺便看它滚到了谁
    ;(Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = function (this: Element) {
      seen.push(this)
    }
    expect(revealAnnotation(root, '技术', 0)).toBe(true)
    expect(seen[0].textContent).toBe('技术')
    seen.length = 0
    expect(revealAnnotation(root, '技术', 1)).toBe(true)
    // 第 2 处是整段被一个 span 包住的那个「技术段」
    expect(seen[0].textContent).toBe('技术段')
  })

  it('正文里没有这个词条：返回 false（调用方据此提示）', () => {
    const root = body()
    ;(Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => {}
    expect(revealAnnotation(root, '不存在的词', 0)).toBe(false)
  })
})


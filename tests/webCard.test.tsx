// @vitest-environment happy-dom
/**
 * Web card face (2026-12-05 requirement; revised 2026-12-16): no url shown; the title row carries
 * the site logo; below the title is the page screenshot when present. Without a screenshot the
 * card stays compact — no placeholder or reserved screenshot area.
 * Assertions are pinned at two layers: "what present emits" + "what WebCardRow renders".
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { setLocale } from '../src/i18n'
import { webKindSpec } from '../src/learn/v4/kinds/web'
import {
  CARD_FRAME_H,
  CARD_H,
  CARD_META_ROW,
  CARD_PAD_B,
  OUTLINE_HEAD,
  webShotHeight,
} from '../src/learn/v4/canvasMetrics'
import type { NodeRecord } from '../src/learn/v4/types'
import { WebCardRow } from '../src/components/learn/structure/WebCardRow'
import type { CardView } from '../src/components/learn/structure/structureView'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: ReturnType<typeof createRoot> | null = null

afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
})

beforeAll(() => setLocale('zh'))

const node = (data: Record<string, unknown>): NodeRecord<'web'> =>
  ({
    id: 'w1',
    goalId: 'g1',
    kind: 'web',
    title: '示例文章',
    createdAt: 0,
    updatedAt: 0,
    data: { url: 'https://example.com/a', ...data },
  }) as NodeRecord<'web'>

function render(el: React.ReactElement): HTMLElement {
  const host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root!.render(el))
  return host
}

describe('网页卡的呈现', () => {
  it('present 带标题 + logo + 截图，url 只作为「待绑定」判据、不上卡面', () => {
    const p = webKindSpec.canvas.present(node({ icon: 'data:image/png;base64,A', shot: 'data:image/jpeg;base64,B' }), {} as never)
    expect(p.subtitle).toBe('')
    expect(p.title).toBe('示例文章')
    expect(p.web).toEqual({
      url: 'https://example.com/a',
      icon: 'data:image/png;base64,A',
      shot: 'data:image/jpeg;base64,B',
    })
    // The url does not enter presentation: no address on the card face
    expect(p.subtitle).not.toContain('example.com')
    expect(p.title).not.toContain('example.com')
  })

  it('截图带高宽比时，present 与卡高都按比例展开', () => {
    const withAspect = node({ shot: 'data:image/jpeg;base64,B', shotAspect: 1.5 })
    const p = webKindSpec.canvas.present(withAspect, {} as never)
    expect(p.web?.shotAspect).toBe(1.5)
    expect(webKindSpec.canvas.measureHeight(withAspect, {} as never)).toBe(
      CARD_FRAME_H + OUTLINE_HEAD + CARD_META_ROW + webShotHeight(1.5) + CARD_PAD_B,
    )
  })

  it('待绑定的卡（url 空串）：present 给出空 url，卡面只出地址输入框', () => {
    const blank = node({ url: '' })
    const p = webKindSpec.canvas.present(blank, {} as never)
    expect(p.web?.url).toBe('')
    expect(p.web?.shot).toBeUndefined()
  })

  it('有截图时卡高 = 标题框 + 截图区（按比例撑开）；无截图时保持普通卡高度', () => {
    expect(webKindSpec.canvas.measureHeight(node({ shot: 'data:image/jpeg;base64,B' }), {} as never)).toBe(
      CARD_FRAME_H + OUTLINE_HEAD + CARD_META_ROW + webShotHeight() + CARD_PAD_B,
    )
    expect(webKindSpec.canvas.measureHeight(node({}), {} as never)).toBe(CARD_H)
    expect(webKindSpec.canvas.measureHeight(node({ url: '' }), {} as never)).toBe(CARD_H)
  })

  it('有截图就完整显示（按截图比例撑高、不可拖拽）', () => {
    const host = render(
      createElement(WebCardRow, {
        card: { web: { shot: 'data:image/jpeg;base64,B', shotAspect: 1.25 } } as unknown as CardView,
      }),
    )
    const img = host.querySelector('img')
    expect(img).toBeTruthy()
    expect(img?.getAttribute('draggable')).toBe('false')
    expect(img?.className).toContain('object-contain')
    expect((img as HTMLElement).style.height).toBe(`${webShotHeight(1.25)}px`)
  })

  it('没截图时不渲染占位，也不保留截图区域', () => {
    const host = render(createElement(WebCardRow, { card: {} as unknown as CardView }))
    expect(host.querySelector('img')).toBeNull()
    expect(host.querySelector('[style*="height"]')).toBeNull()
    expect(host.firstElementChild).toBeNull()
    expect(host.textContent).toBe('')
  })

  it('待绑定的卡出地址输入框：回车提交，把地址交给宿主绑一次', () => {
    const calls: Array<[string, string]> = []
    const host = render(
      createElement(WebCardRow, {
        card: { uuid: 'w1', web: { url: '' } } as unknown as CardView,
        onBindUrl: (uuid, raw) => calls.push([uuid, raw]),
      }),
    )
    const input = host.querySelector('input')
    expect(input).toBeTruthy()
    expect(host.querySelector('img')).toBeNull()
    expect(host.textContent).not.toContain('待绑定页面')
    expect(host.querySelector('[style*="min-height"], [style*="minHeight"]')).toBeNull()
    // Controlled input: write the text via the native setter + input event so React recognizes it
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    act(() => {
      setter?.call(input, '  https://example.com/x  ')
      input!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => {
      input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(calls).toEqual([['w1', 'https://example.com/x']])
  })
})

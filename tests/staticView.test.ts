// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { hydrateStaticFiles, setStaticView } from '../src/lib/staticView'
import type { StaticResource } from '../src/learn/static'

/*
 * 教学文档里的插图：加载完成后必须是「居中的块 + 正下方小字图注」。
 *
 * 这些用例盯的是 DOM 形态（谁包着谁、类名挂在哪、图注写了几行），因为居中与字号全部由
 * CSS 承担，而 CSS 的入口就是这个 figure 类名 —— 形态错了，样式再对也不会生效。
 */

const UUID = '3f2a1b7c-1111-4222-8333-444455556666'
const DATA_URL = 'data:image/png;base64,iVBORw0KGgo='

const res = (over: Partial<StaticResource> = {}): StaticResource => ({
  uuid: UUID,
  name: 'gradient-descent',
  ext: 'png',
  type: 'binary',
  description: '',
  createdAt: 0,
  updatedAt: 0,
  bytes: 1024,
  hash: 'h',
  ...over,
})

/** Mount a doc body with one moji:static illustration and hydrate it */
const mount = (
  html: string,
  opts: { resource?: StaticResource | null; url?: string | null; load?: () => Promise<string | null> } = {},
): { root: HTMLElement; undo: () => void } => {
  document.body.innerHTML = `<div class="note-preview">${html}</div>`
  const root = document.body.querySelector<HTMLElement>('.note-preview')!
  setStaticView({
    resource: () => (opts.resource === undefined ? res() : opts.resource),
    cachedUrl: () => (opts.url === undefined ? DATA_URL : opts.url),
    loadUrl: opts.load ?? (async () => DATA_URL),
    reveal: () => {},
    subscribe: () => () => {},
  })
  const undo = hydrateStaticFiles(root)
  return { root, undo }
}

afterEach(() => {
  setStaticView(null)
  document.body.innerHTML = ''
})

describe('教学文档插图：居中 + 图注', () => {
  it('缓存命中时直接进入 figure 形态，图注取 Markdown 的 alt', () => {
    const { root } = mount(`<p><img src="moji:static/${UUID}" alt="梯度下降三步直观示意"></p>`)

    const frame = root.querySelector<HTMLElement>('.moji-static-imgwrap')!
    expect(frame.classList.contains('moji-static-figure')).toBe(true)
    // 装载阶段的虚线底与「读取中」必须一起退场，否则会留在图下面
    expect(frame.classList.contains('moji-static-loading')).toBe(false)
    expect(frame.querySelector('.moji-static-hint')).toBeNull()
    expect(frame.querySelector<HTMLImageElement>('img')!.getAttribute('src')).toBe(DATA_URL)

    const caption = frame.querySelector<HTMLElement>('.moji-static-caption')!
    expect(caption.textContent).toBe('梯度下降三步直观示意')
    // 图注是 figure 的子节点（正下方），不是 <p> 的兄弟
    expect(caption.parentElement).toBe(frame)
  })

  it('没有 alt 时图注退回资源条目的 caption，再退回 name', () => {
    const withCaption = mount(`<p><img src="moji:static/${UUID}"></p>`, {
      resource: res({ caption: '损失曲面', name: 'gradient-descent' }),
    })
    expect(withCaption.root.querySelector('.moji-static-caption')!.textContent).toBe('损失曲面')
    withCaption.undo()

    const withName = mount(`<p><img src="moji:static/${UUID}"></p>`)
    expect(withName.root.querySelector('.moji-static-caption')!.textContent).toBe('gradient-descent')
  })

  it('alt 是空白串时不算有了图注（不能渲染一行空小字）', () => {
    const { root } = mount(`<p><img src="moji:static/${UUID}" alt="   "></p>`, {
      resource: res({ caption: '损失曲面' }),
    })
    expect(root.querySelector('.moji-static-caption')!.textContent).toBe('损失曲面')
  })

  it('重复渲染不会叠加第二行图注，也不会把图片再包一层', () => {
    const { root } = mount(`<p><img src="moji:static/${UUID}" alt="示意"></p>`)
    const first = hydrateStaticFiles(root)
    first()

    expect(root.querySelectorAll('.moji-static-imgwrap').length).toBe(1)
    expect(root.querySelectorAll('.moji-static-caption').length).toBe(1)
    expect(root.querySelectorAll('img').length).toBe(1)
  })

  it('先进占位形态、字节回来再落成 figure，图注只留一行', async () => {
    const { root } = mount(`<p><img src="moji:static/${UUID}" alt="示意"></p>`, { url: null })
    const loading = root.querySelector<HTMLElement>('.moji-static-imgwrap')!
    expect(loading.classList.contains('moji-static-loading')).toBe(true)
    expect(loading.classList.contains('moji-static-figure')).toBe(false)

    // 字节落盘 → 缓存通知 → 上层重跑一遍水合
    setStaticView({
      resource: () => res(),
      cachedUrl: () => DATA_URL,
      loadUrl: async () => DATA_URL,
      reveal: () => {},
      subscribe: () => () => {},
    })

    const frame = root.querySelector<HTMLElement>('.moji-static-imgwrap')!
    expect(frame).toBe(loading) // 复用同一个壳，不重建 DOM（否则会闪一下）
    expect(frame.classList.contains('moji-static-figure')).toBe(true)
    expect(frame.classList.contains('moji-static-loading')).toBe(false)
    expect(frame.querySelectorAll('.moji-static-caption').length).toBe(1)
    expect(frame.querySelectorAll('img').length).toBe(1)
  })

  it('图片实在读不出来时退化成文件卡，且不会留下半截 figure', () => {
    const { root } = mount(`<p><img src="moji:static/${UUID}" alt="示意"></p>`)
    // 真的加载失败：<img> 的 src 就是本次写入的 data URL，此时才允许判死（占位阶段不算）
    const img = root.querySelector('img')!
    expect(img.getAttribute('src')).toBe(DATA_URL)
    img.dispatchEvent(new Event('error'))

    expect(root.querySelector('.moji-static-card')).not.toBeNull()
    expect(root.querySelector('.moji-static-caption')).toBeNull()
  })
})
// @vitest-environment happy-dom
/**
 * Local file links in rendered Markdown (see src/lib/localUrl, src/lib/nodeLink).
 *
 * Two production constraints are pinned here:
 * 1. A link whose target is an absolute local path (drive / UNC, bare or file:///) is emitted
 *    as `unyra:file/<encoded>` — the DOM never carries a navigable `file://` or bare path;
 * 2. Clicking such a link is intercepted in-app: preventDefault (no navigation) and the
 *    registered handler receives the absolute path.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import MarkdownView from '../src/components/MarkdownView'
import { renderNote } from '../src/lib/markdown'
import { setLocalFileHandler } from '../src/lib/nodeLink'
import { isLocalPathLike, localFileHref, localPathFromHref } from '../src/lib/localUrl'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

afterEach(() => {
  setLocalFileHandler(null)
  document.body.innerHTML = ''
})

describe('localUrl 纯函数：往返与边界', () => {
  it('盘符路径 / file:/// / 反斜杠写法统一解析成绝对路径', () => {
    expect(localPathFromHref('C:/Users/me/a.jpg')).toBe('C:/Users/me/a.jpg')
    expect(localPathFromHref('C:\\Users\\me\\a.jpg')).toBe('C:/Users/me/a.jpg')
    expect(localPathFromHref('file:///C:/Users/me/a.jpg')).toBe('C:/Users/me/a.jpg')
    expect(localPathFromHref('unyra:file/C%3A/Users/me/a.jpg')).toBe('C:/Users/me/a.jpg')
    expect(localPathFromHref('moji:file/C%3A/Users/me/a.jpg')).toBe('C:/Users/me/a.jpg')
  })

  it('空格、中文、%20 编码都能往返', () => {
    const cases = [
      'C:/Users/me/a b.png',
      'C:/Users/me/图片/头像 tutor.png',
      'C:/Users/me/a%20b.png',
    ]
    for (const input of cases) {
      const href = localFileHref(input)
      expect(href, input).toBeTruthy()
      expect(href!.startsWith('unyra:file/')).toBe(true)
      expect(localPathFromHref(href!), input).toBe(localPathFromHref(input))
    }
    expect(localPathFromHref('file:///C:/Users/me/a%20b.png')).toBe('C:/Users/me/a b.png')
    expect(localPathFromHref('file:///C:/Users/me/%E5%9B%BE%E7%89%87.png')).toBe(
      'C:/Users/me/图片.png',
    )
  })

  it('UNC 共享路径也认（反斜杠与 file:// 形式）', () => {
    expect(localPathFromHref('\\\\server\\share\\a b.png')).toBe('//server/share/a b.png')
    expect(localPathFromHref('file://server/share/a%20b.png')).toBe('//server/share/a b.png')
  })

  it('非本地 URL / 锚点 / 相对路径 / 空值返回 null', () => {
    for (const value of [
      'https://example.com/x.png',
      'http://example.com/x.png',
      'mailto:a@b.c',
      '#anchor',
      'docs/README.md',
      'docs/../a.md',
      'data:image/png;base64,AAA',
      '//cdn.example.com/x.png',
      'moji:static/abc123',
      '',
      '   ',
      null,
      undefined,
    ]) {
      expect(localPathFromHref(value), String(value)).toBeNull()
      expect(isLocalPathLike(value), String(value)).toBe(false)
    }
  })

  it('isLocalPathLike 只认本地盘 / UNC / file://', () => {
    expect(isLocalPathLike('C:/a/b.png')).toBe(true)
    expect(isLocalPathLike('C:\\a\\b.png')).toBe(true)
    expect(isLocalPathLike('\\\\server\\share\\b.png')).toBe(true)
    expect(isLocalPathLike('file:///C:/a/b.png')).toBe(true)
    expect(isLocalPathLike('/abs.png')).toBe(false)
  })
})

describe('Markdown 渲染：本地路径链接改成 unyra:file，DOM 里不出现 file://', () => {
  it('三种本地写法都渲染成 unyra:file/...，点击在应用内打开', async () => {
    const opened: string[] = []
    setLocalFileHandler((p) => opened.push(p))

    const source = [
      '[avatar](C:/Users/me/avatar-tutor.jpg)',
      '[avatar](file:///C:/Users/me/avatar-tutor.jpg)',
      '[avatar](C:\\Users\\me\\avatar-tutor.jpg)',
    ].join('\n')
    const html = renderNote(source)
    expect(html).not.toContain('file://')

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => root.render(createElement(MarkdownView, { html })))
    await flush()

    const body = host.firstElementChild as HTMLElement
    expect(body.innerHTML).not.toContain('file://')
    const anchors = Array.from(body.querySelectorAll<HTMLAnchorElement>('a[href^="unyra:file/"]'))
    expect(anchors).toHaveLength(3)
    for (const anchor of anchors) {
      const path = localPathFromHref(anchor.getAttribute('href'))
      expect(path).toBe('C:/Users/me/avatar-tutor.jpg')
    }

    const ev = new MouseEvent('click', { bubbles: true, cancelable: true })
    anchors[0]!.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
    expect(opened).toEqual(['C:/Users/me/avatar-tutor.jpg'])

    act(() => root.unmount())
  })

  it('手写 HTML 块里的本地路径在水合阶段同样改成应用内链接', async () => {
    const opened: string[] = []
    setLocalFileHandler((p) => opened.push(p))

    const html = renderNote('<a href="C:/Users/me/hand.jpg">hand</a>')
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => root.render(createElement(MarkdownView, { html })))
    await flush()

    const body = host.firstElementChild as HTMLElement
    const anchor = body.querySelector<HTMLAnchorElement>('a[href]')
    expect(anchor).toBeTruthy()
    const href = anchor!.getAttribute('href') ?? ''
    expect(href.startsWith('unyra:file/')).toBe(true)
    expect(body.innerHTML).not.toContain('file://')

    const ev = new MouseEvent('click', { bubbles: true, cancelable: true })
    anchor!.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
    expect(opened).toEqual(['C:/Users/me/hand.jpg'])

    act(() => root.unmount())
  })

  it('外链不走本地文件处理器，也不被拦成本地链接', async () => {
    const opened: string[] = []
    setLocalFileHandler((p) => opened.push(p))

    const html = renderNote('[site](https://example.com/guide)')
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => root.render(createElement(MarkdownView, { html })))
    await flush()

    const anchor = host.querySelector('a[href="https://example.com/guide"]')
    expect(anchor).toBeTruthy()
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true })
    anchor!.dispatchEvent(ev)
    expect(opened).toEqual([])

    act(() => root.unmount())
  })
})

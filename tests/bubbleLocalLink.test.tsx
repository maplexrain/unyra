// @vitest-environment happy-dom
/**
 * Local file links in chat bubbles (BubbleRichText): a markdown link to an absolute local
 * path renders as an in-app `unyra:file/...` href (never `file://`); clicking it hands the
 * absolute path to the registered local-file handler and prevents the browser default, so it
 * opens a local tab / media preview instead of a blocked Chromium navigation.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { BubbleRichText } from '../src/components/agent/panel/BubbleRichText'
import { setLocalFileHandler } from '../src/lib/nodeLink'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('气泡内本地文件链接', () => {
  let opened: string[] = []

  afterEach(() => {
    setLocalFileHandler(null)
    opened = []
  })

  it('unyra:file/... 链接点击走本地处理器并 preventDefault，不产出 file://', () => {
    setLocalFileHandler((path) => opened.push(path))
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    act(() => {
      root.render(createElement(BubbleRichText, { text: '[avatar](C:/Users/maxwell/avatar-tutor.jpg)' }))
    })

    const anchor = host.querySelector('a')!
    expect(anchor).toBeTruthy()
    expect(anchor.getAttribute('href')).toContain('unyra:file/')
    expect(anchor.getAttribute('href')?.startsWith('file:')).toBe(false)

    const ev = new MouseEvent('click', { bubbles: true, cancelable: true })
    act(() => {
      anchor.dispatchEvent(ev)
    })

    expect(opened).toEqual(['C:/Users/maxwell/avatar-tutor.jpg'])
    expect(ev.defaultPrevented).toBe(true)

    act(() => root.unmount())
    host.remove()
  })

  it('普通外链仍交给浏览器，不走本地处理器', () => {
    setLocalFileHandler((path) => opened.push(path))
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    act(() => {
      root.render(createElement(BubbleRichText, { text: '[site](https://example.com/page)' }))
    })

    const anchor = host.querySelector('a')!
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true })
    act(() => {
      anchor.dispatchEvent(ev)
    })

    expect(opened).toHaveLength(0)
    act(() => root.unmount())
    host.remove()
  })
})

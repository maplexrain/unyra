// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import {
  clearFaviconCache,
  ensureFavicon,
  faviconLinksFromHtml,
  faviconOriginOf,
  getCachedFavicon,
  rememberFavicon,
  subscribeFavicon,
} from '../src/learn/web/faviconCache'
import { SiteFavicon } from '../src/components/learn/SiteFavicon'
import { DeliveryBlock } from '../src/components/agent/panel/DeliveryBlock'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const win = window as unknown as { mojiNative?: unknown; unyraNative?: unknown }
const initialMoji = win.mojiNative
const initialUnyra = win.unyraNative
const ICON = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

function installWebBridge(web: {
  fetch?: (url: string) => Promise<unknown>
  fetchBinary?: (url: string) => Promise<unknown>
}): void {
  win.unyraNative = undefined
  win.mojiNative = {
    web: {
      fetch: web.fetch ?? vi.fn(async () => ({ ok: false, error: 'no fetch' })),
      fetchBinary: web.fetchBinary ?? vi.fn(async () => ({ ok: false, error: '404' })),
    },
  }
}

async function flush(ms = 20): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
}

beforeEach(() => {
  clearFaviconCache()
  try {
    localStorage.clear()
  } catch {
    // ignore
  }
  win.mojiNative = undefined
  win.unyraNative = undefined
})

afterEach(() => {
  clearFaviconCache()
  win.mojiNative = initialMoji
  win.unyraNative = initialUnyra
})

describe('网站交付项图标缓存 (Site favicon cache)', () => {
  it('按 origin 缓存图标，同一站点再次读取不会重复抓取', async () => {
    const fetchBinary = vi.fn(async (url: string) =>
      url === 'https://example.test/favicon.ico'
        ? {
            ok: true as const,
            url,
            finalUrl: url,
            status: 200,
            contentType: 'image/png',
            mime: 'image/png',
            bytes: 68,
            dataUrl: ICON,
          }
        : { ok: false as const, error: '404' },
    )
    const fetchPage = vi.fn(async () => ({ ok: false as const, error: 'no page' }))
    installWebBridge({ fetch: fetchPage, fetchBinary })

    expect(faviconOriginOf('https://example.test/a/b?x=1#h')).toBe('https://example.test')
    expect(faviconOriginOf('ftp://example.test/a')).toBeNull()

    await expect(ensureFavicon('https://example.test/docs/start')).resolves.toBe(ICON)
    expect(fetchBinary).toHaveBeenCalledWith('https://example.test/favicon.ico')
    expect(getCachedFavicon('https://example.test/another/page')).toBe(ICON)
    const saved = JSON.parse(localStorage.getItem('moji:web:favicon-cache:v1') ?? '{}') as Record<
      string,
      { icon?: string }
    >
    expect(saved['https://example.test']?.icon).toBe(ICON)

    // Different path on the same origin: memory cache hit, no second fetch
    await expect(ensureFavicon('https://example.test/another/page')).resolves.toBe(ICON)
    expect(fetchBinary).toHaveBeenCalledTimes(1)
    expect(fetchPage).not.toHaveBeenCalled()
  })

  it('/favicon.ico 不存在时解析页面 <link rel="icon"> 并生效', async () => {
    const fetchBinary = vi.fn(async (url: string) => {
      if (url === 'https://docs.test/assets/logo.svg') {
        return {
          ok: true as const,
          url,
          finalUrl: url,
          status: 200,
          contentType: 'image/svg+xml',
          mime: 'image/svg+xml',
          bytes: 32,
          dataUrl: ICON,
        }
      }
      return { ok: false as const, error: '404' }
    })
    const fetchPage = vi.fn(async (url: string) => ({
      ok: true as const,
      url,
      finalUrl: 'https://docs.test/guide/start',
      status: 200,
      contentType: 'text/html',
      kind: 'html' as const,
      text: '<html><head><link rel="icon" href="/assets/logo.svg" sizes="32x32"></head></html>',
      bytes: 80,
      truncated: false,
    }))
    installWebBridge({ fetch: fetchPage, fetchBinary })

    await expect(ensureFavicon('https://docs.test/guide/start')).resolves.toBe(ICON)
    expect(fetchBinary.mock.calls.map(([u]) => u)).toEqual([
      'https://docs.test/favicon.ico',
      'https://docs.test/assets/logo.svg',
    ])
    expect(fetchPage).toHaveBeenCalledWith('https://docs.test/guide/start')
  })

  it('页面没有任何可用图标时降级为 null 并短暂缓存避免反复请求', async () => {
    const fetchBinary = vi.fn(async () => ({ ok: false as const, error: '404' }))
    const fetchPage = vi.fn(async () => ({ ok: true as const, url: '', finalUrl: '', status: 200, contentType: 'text/html', kind: 'html' as const, text: '<html></html>', bytes: 13, truncated: false }))
    installWebBridge({ fetch: fetchPage, fetchBinary })

    await expect(ensureFavicon('https://empty.test/')).resolves.toBeNull()
    expect(getCachedFavicon('https://empty.test/x')).toBeNull()
    await expect(ensureFavicon('https://empty.test/y')).resolves.toBeNull()
    expect(fetchBinary).toHaveBeenCalledTimes(1)
    expect(fetchPage).toHaveBeenCalledTimes(1)
  })

  it('faviconLinksFromHtml 解析相对路径并按尺寸/优先级排序', () => {
    const links = faviconLinksFromHtml(
      [
        '<link rel="stylesheet" href="/app.css">',
        '<link rel="icon" href="/favicon-16.png" sizes="16x16">',
        '<link rel="shortcut icon" href="/favicon-32.png" sizes="32x32">',
        '<link rel="apple-touch-icon" href="/touch.png">',
        '<link rel="mask-icon" href="/mask.svg">',
      ].join(''),
      'https://site.test/guide/',
    )
    expect(links).toEqual([
      'https://site.test/favicon-32.png',
      'https://site.test/favicon-16.png',
      'https://site.test/touch.png',
    ])
  })

  it('SiteFavicon 优先使用 seed 图标并写入缓存；无图标时回退默认地球图标', async () => {
    const fetchBinary = vi.fn(async () => ({ ok: false as const, error: '404' }))
    installWebBridge({ fetchBinary })

    const div = document.createElement('div')
    const root = createRoot(div)
    await act(async () => {
      root.render(React.createElement(SiteFavicon, { url: 'https://seed.test/page', seed: ICON }))
    })
    const img = div.querySelector('img[data-site-favicon="1"]')
    expect(img?.getAttribute('src')).toBe(ICON)
    expect(getCachedFavicon('https://seed.test/other')).toBe(ICON)
    expect(fetchBinary).not.toHaveBeenCalled()
    await act(async () => {
      root.unmount()
    })

    // A site with no icon stays on the default globe SVG
    const div2 = document.createElement('div')
    const root2 = createRoot(div2)
    await act(async () => {
      root2.render(React.createElement(SiteFavicon, { url: 'https://none.test/page' }))
    })
    await flush()
    expect(div2.querySelector('img[data-site-favicon="1"]')).toBeNull()
    expect(div2.querySelector('svg')).toBeTruthy()
    await act(async () => {
      root2.unmount()
    })
  })

  it('参考来源加载目标网站图标后展示 <img>，并通知订阅者刷新', async () => {
    let resolveBinary: (value: unknown) => void = () => {}
    const pending = new Promise((resolve) => {
      resolveBinary = resolve
    })
    const fetchBinary = vi.fn(async (url: string) =>
      url === 'https://news.test/favicon.ico'
        ? pending
        : { ok: false as const, error: '404' },
    )
    installWebBridge({ fetchBinary })
    const seen: string[] = []
    const unsub = subscribeFavicon(() => seen.push('changed'))
    const view = document.createElement('div')
    const root = createRoot(view)
    await act(async () => {
      root.render(
        React.createElement(DeliveryBlock, {
          delivery: { files: [], sources: [{ title: '新闻站', url: 'https://news.test/article' }] },
          goalId: 'gA',
        }),
      )
    })
    expect(view.querySelector('[data-delivery-source="1"] [data-delivery-icon="web"] svg')).toBeTruthy()
    expect(view.querySelector('img[data-site-favicon="1"]')).toBeNull()

    await act(async () => {
      resolveBinary({
        ok: true,
        url: 'https://news.test/favicon.ico',
        finalUrl: 'https://news.test/favicon.ico',
        status: 200,
        contentType: 'image/png',
        mime: 'image/png',
        bytes: 68,
        dataUrl: ICON,
      })
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    unsub()

    const img = view.querySelector('[data-delivery-source="1"] [data-delivery-icon="web"] img[data-site-favicon="1"]')
    expect(img?.getAttribute('src')).toBe(ICON)
    expect(seen.length).toBeGreaterThan(0)
    expect(getCachedFavicon('https://news.test/other')).toBe(ICON)

    await act(async () => {
      root.unmount()
    })
  })

  it('rememberFavicon 可直接写入站点缓存', () => {
    rememberFavicon('https://manual.test/a', ICON)
    expect(getCachedFavicon('https://manual.test/b')).toBe(ICON)
  })
})
/** @vitest-environment happy-dom */
/**
 * HTML reading/preview frames run with `sandbox="allow-same-origin"` (no allow-scripts).
 * Executable markup must be removed before the document reaches srcDoc / doc.write; otherwise
 * Chromium logs `Blocked script execution in 'about:srcdoc'` whenever interaction touches it.
 */
import { describe, expect, it } from 'vitest'
import { sanitizeSandboxHtml } from '../src/lib/sanitizeSandboxHtml'

describe('sanitizeSandboxHtml', () => {
  it('removes scripts, inline handlers, javascript: URLs, preload links and refresh meta while keeping content', () => {
    const out = sanitizeSandboxHtml(`<!doctype html>
      <html lang="zh-CN">
        <head>
          <meta http-equiv="refresh" content="0;url=https://evil.example">
          <link rel="preload" href="x.js">
          <link rel="modulepreload" href="y.js">
          <link rel="manifest" href="site.webmanifest">
          <style>p { color: red }</style>
        </head>
        <body onload="alert(1)">
          <p id="p1" onclick="alert(2)">正文 <a id="bad" href="javascript:alert(3)">坏链接</a> <a id="good" href="https://example.com">好链接</a></p>
          <script>window.__ran = true</script>
          <noscript><p>fallback</p></noscript>
          <div id="nested" srcdoc="<script>alert(4)</script>"></div>
        </body>
      </html>`)
    const doc = new DOMParser().parseFromString(out, 'text/html')
    expect(doc.querySelector('script')).toBeNull()
    expect(doc.querySelector('noscript')).toBeNull()
    expect(doc.querySelector('meta[http-equiv="refresh"]')).toBeNull()
    expect(doc.querySelector('link[rel="preload"]')).toBeNull()
    expect(doc.querySelector('link[rel="modulepreload"]')).toBeNull()
    expect(doc.querySelector('link[rel="manifest"]')).not.toBeNull()
    expect(doc.documentElement.getAttribute('lang')).toBe('zh-CN')
    expect(doc.body.hasAttribute('onload')).toBe(false)
    const p = doc.querySelector('#p1')!
    expect(p.textContent).toContain('正文')
    expect(p.hasAttribute('onclick')).toBe(false)
    expect(doc.querySelector('#bad')?.hasAttribute('href')).toBe(false)
    expect(doc.querySelector('#good')?.getAttribute('href')).toBe('https://example.com')
    expect(doc.querySelector('#nested')?.hasAttribute('srcdoc')).toBe(false)
    expect(doc.querySelector('style')?.textContent).toContain('color: red')
    expect(out.toLowerCase()).not.toContain('javascript:')
    expect(out).not.toContain('window.__ran')
  })
})
/**
 * Three hard rules for fetching web pages (see electron/web-core): whether an address can
 * be fetched, what content it counts as, and what encoding it is read in.
 *
 * Why pinned separately: these are the **security boundary** (no opening for the agent to
 * read local services) and the "readable or not" boundary (half of Chinese sites carry no
 * charset), and they need no network at all — one case locks each private-network verdict,
 * and any change turns the cases red.
 */
import { describe, expect, it } from 'vitest'

// The main process speaks its own locale (electron/i18n, English by default). Pin it to zh here
// so the assertions below can keep checking the user-facing Chinese wording of each verdict.
import { setLocale as setMainLocale } from '../electron/i18n'

import {
  WEB_MAX_BYTES,
  WEB_TIMEOUT_MS,
  charsetFromHtml,
  charsetOf,
  isPrivateHost,
  kindOfContentType,
  shouldRetryWithAlt,
  webUrlBlockReason,
} from '../electron/web-core'

setMainLocale('zh')

describe('403/429 换指纹重试的判据', () => {
  it('只认这两个状态码（别的一律不重试，不把时限烧在 hopeless 的地址上）', () => {
    expect(shouldRetryWithAlt(403)).toBe(true)
    expect(shouldRetryWithAlt(429)).toBe(true)
    expect(shouldRetryWithAlt(200)).toBe(false)
    expect(shouldRetryWithAlt(404)).toBe(false)
    expect(shouldRetryWithAlt(500)).toBe(false)
  })
})

describe('地址能不能抓', () => {
  it('正常的 http/https 放行', () => {
    for (const url of ['https://example.com/a?b=1#c', 'http://8.8.8.8/', 'http://172.32.0.1/x']) {
      expect(webUrlBlockReason(url), url).toBeNull()
    }
  })

  it('别的协议一律拒绝', () => {
    expect(webUrlBlockReason('ftp://example.com/a')).toContain('http')
    expect(webUrlBlockReason('file:///C:/Windows/win.ini')).toContain('http')
    expect(webUrlBlockReason('llm-proxy://example.com/a')).toContain('http')
    expect(webUrlBlockReason('随便写点什么')).toContain('完整地址')
    expect(webUrlBlockReason('')).toContain('完整地址')
  })

  it('本机与内网一律拒绝（agent 是模型写的代码，不能给它读本机服务的口子）', () => {
    for (const url of [
      'http://localhost:3080/',
      'http://127.0.0.1/',
      'http://0.0.0.0/',
      'http://10.0.0.5/',
      'http://192.168.1.1/',
      'http://172.16.0.1/',
      'http://172.31.255.254/',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]/',
      'http://nas.local/',
      'http://db.internal/',
    ]) {
      expect(webUrlBlockReason(url), url).toContain('内网')
    }
  })

  it('私网判定只认那几个网段（172.32 不是私网）', () => {
    expect(isPrivateHost('172.15.0.1')).toBe(false)
    expect(isPrivateHost('172.16.0.1')).toBe(true)
    expect(isPrivateHost('11.0.0.1')).toBe(false)
    expect(isPrivateHost('example.com')).toBe(false)
  })
})

describe('算什么内容', () => {
  it('html / text / 别的', () => {
    expect(kindOfContentType('text/html; charset=utf-8')).toBe('html')
    expect(kindOfContentType('application/xhtml+xml')).toBe('html')
    expect(kindOfContentType('text/plain')).toBe('text')
    expect(kindOfContentType('application/json')).toBe('text')
    expect(kindOfContentType('application/pdf')).toBe('other')
    expect(kindOfContentType('image/png')).toBe('other')
    // No content-type: try once as a web page (many static sites simply omit it)
    expect(kindOfContentType(null)).toBe('html')
  })

  it('体积与时间都有硬上限', () => {
    expect(WEB_MAX_BYTES).toBe(4 * 1024 * 1024)
    expect(WEB_TIMEOUT_MS).toBe(20_000)
  })
})

describe('按什么编码读', () => {
  it('响应头里的 charset', () => {
    expect(charsetOf('text/html; charset=UTF-8')).toBe('utf-8')
    expect(charsetOf('text/html; charset=gb2312')).toBe('gb18030')
    expect(charsetOf('text/html; charset="GBK"')).toBe('gb18030')
    expect(charsetOf('text/html')).toBe('utf-8')
  })

  it('响应头没有就看 <meta charset>（中文站很常见）', () => {
    expect(charsetFromHtml('<html><head><meta charset="gbk"><title>x</title>')).toBe('gb18030')
    expect(charsetFromHtml('<meta http-equiv="Content-Type" content="text/html; charset=utf-8">')).toBe('utf-8')
    expect(charsetFromHtml('<html><head><title>x</title>')).toBe('utf-8')
  })
})

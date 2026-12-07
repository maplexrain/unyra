// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import type { WebviewTag } from 'electron'
import { runGuestScript } from '../src/learn/web/guestScript'

function guest(overrides: Partial<WebviewTag>): WebviewTag {
  return {
    isConnected: true,
    executeJavaScript: vi.fn(async () => 'ok'),
    ...overrides,
  } as unknown as WebviewTag
}

describe('runGuestScript', () => {
  it('已附着的 webview 正常执行并返回结果', async () => {
    const executeJavaScript = vi.fn(async () => 'ok')
    const wv = guest({ executeJavaScript })
    await expect(runGuestScript(wv, '1 + 1')).resolves.toBe('ok')
    expect(executeJavaScript).toHaveBeenCalledWith('1 + 1')
  })

  it('webview 未附着时不调用 executeJavaScript', () => {
    const executeJavaScript = vi.fn(async () => 'ok')
    const wv = guest({ isConnected: false, executeJavaScript })
    expect(runGuestScript(wv, '1 + 1')).toBeNull()
    expect(executeJavaScript).not.toHaveBeenCalled()
  })

  it('dom-ready 未发出导致同步抛错时折成 null，不冒泡成未处理异常', () => {
    const wv = guest({
      executeJavaScript: (() => {
        throw new Error('The WebView must be attached to the DOM and the dom-ready event emitted before this method can be called.')
      }) as unknown as WebviewTag['executeJavaScript'],
    })
    expect(runGuestScript(wv, '1 + 1')).toBeNull()
  })

  it('脚本执行失败（异步 reject）同样折成 null', async () => {
    const wv = guest({ executeJavaScript: vi.fn(async () => Promise.reject(new Error('guest crashed'))) })
    await expect(runGuestScript(wv, '1 + 1')).resolves.toBeNull()
  })
})

// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import SponsorsDoc from '../src/components/sponsor/SponsorsDoc'
import {
  SPONSORS_CACHE_KEY,
  getInitialSponsorsMarkdown,
  isValidSponsorMarkdown,
  fetchLatestSponsorsMarkdown,
  parseSponsorsMarkdown,
} from '../src/lib/sponsorDoc'
import * as nativeModule from '../src/lib/native'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

describe('SponsorDoc 动态致谢名单与数据拉取', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('isValidSponsorMarkdown 准确验证赞助者名单内容', () => {
    expect(isValidSponsorMarkdown('')).toBe(false)
    expect(isValidSponsorMarkdown(null)).toBe(false)
    expect(isValidSponsorMarkdown('短文本')).toBe(false)
    expect(
      isValidSponsorMarkdown(
        '# Unyra · Acknowledgements and sponsors\n\n| Sponsor | Channel | Date |\n| Ruibao | WeChat | 2026-10-27 |',
      ),
    ).toBe(true)
  })

  it('getInitialSponsorsMarkdown 优先返回本地缓存，无缓存时回退至内置兜底', () => {
    const fallback = getInitialSponsorsMarkdown()
    expect(fallback).toContain('Sponsors')

    const mockCustom = '# Unyra · Acknowledgements and sponsors\n\nNew sponsor: Test User A'
    localStorage.setItem(SPONSORS_CACHE_KEY, mockCustom)
    expect(getInitialSponsorsMarkdown()).toBe(mockCustom)
  })

  it('fetchLatestSponsorsMarkdown 成功拉取远程名单并自动写入 localStorage 缓存', async () => {
    const remoteContent =
      '# Unyra · Acknowledgements and sponsors\n\n| Sponsor | Channel |\n| New remote sponsor | WeChat |'

    // Simulate the native web.fetch returning success
    const nativeSpy = vi.spyOn(nativeModule, 'native').mockReturnValue({
      web: {
        fetch: vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          text: remoteContent,
        }),
      },
    } as any)

    const res = await fetchLatestSponsorsMarkdown(['https://example.com/docs/sponsors.md'])
    expect(res.ok).toBe(true)
    expect(res.content).toBe(remoteContent)
    expect(res.fromRemote).toBe(true)
    expect(localStorage.getItem(SPONSORS_CACHE_KEY)).toBe(remoteContent)
    expect(nativeSpy).toHaveBeenCalled()
  })

  it('SponsorsDoc 组件渲染、挂载自动同步、手动刷新与导出 Markdown', async () => {
    const remoteContent =
      '# Unyra · Acknowledgements and sponsors\n\n| Sponsor | Channel |\n| User Xiao Ming | WeChat |'

    vi.spyOn(nativeModule, 'native').mockReturnValue({
      web: {
        fetch: vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          text: remoteContent,
        }),
      },
      saveText: vi.fn().mockResolvedValue({ ok: true }),
    } as any)

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    await act(async () => {
      root.render(React.createElement(SponsorsDoc))
      // Let the microtasks inside useEffect finish
      await new Promise((r) => setTimeout(r, 20))
    })

    // 1. Verify the title and rendered Markdown HTML contain the fetched sponsors
    expect(container.textContent).toContain('赞助者名单与特别鸣谢')
    expect(container.textContent).toContain('User Xiao Ming')

    // 2. Find the refresh and export buttons
    const buttons = Array.from(container.querySelectorAll('button'))
    const refreshBtn = buttons.find((b) => b.textContent?.includes('刷新'))
    const exportBtn = buttons.find((b) => b.textContent?.includes('导出 Markdown'))
    expect(refreshBtn).toBeTruthy()
    expect(exportBtn).toBeTruthy()

    // 3. Simulate clicking the refresh button
    await act(async () => {
      refreshBtn?.click()
      await new Promise((r) => setTimeout(r, 20))
    })
    expect(container.textContent).toContain('已同步最新名单')

    // 4. Simulate clicking the export button
    await act(async () => {
      exportBtn?.click()
      await new Promise((r) => setTimeout(r, 20))
    })

    // Cleanup
    act(() => {
      root.unmount()
    })
    container.remove()
  })

  it('parseSponsorsMarkdown 能够正确提取表格中的赞助者、渠道与日期并去除加粗标记', () => {
    const md = `
# Sponsors

| Sponsor | Channel | Date |
| :--- | :--- | :--- |
| **Zhang San** | WeChat Appreciation | 2026-10-01 |
| Li Si | Alipay | 2026-10-05 |
| **Wang Wu** | WeChat Appreciation | 2026-11-01 |
`
    const parsed = parseSponsorsMarkdown(md)
    expect(parsed).toHaveLength(3)
    expect(parsed[0]).toEqual({ name: 'Zhang San', channel: 'WeChat Appreciation', date: '2026-10-01' })
    expect(parsed[1]).toEqual({ name: 'Li Si', channel: 'Alipay', date: '2026-10-05' })
    expect(parsed[2]).toEqual({ name: 'Wang Wu', channel: 'WeChat Appreciation', date: '2026-11-01' })
  })
})

// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import SponsorButton from '../src/components/sponsor/SponsorButton'
import * as sponsorDoc from '../src/lib/sponsorDoc'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

describe('SponsorButton 赞助按钮与悬浮赞赏浮层', () => {
  it('正常渲染顶栏赞助按钮，点击后弹出展示发光赞赏码、鸣谢指引与克制真诚说明（不刻意卖惨或提失业）', async () => {
    vi.spyOn(sponsorDoc, 'fetchLatestSponsorsMarkdown').mockResolvedValue({
      ok: true,
      content: sponsorDoc.getInitialSponsorsMarkdown(),
      fromRemote: true,
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    act(() => {
      root.render(React.createElement(SponsorButton))
    })

    // 1. The button exists and contains the text "赞助"
    const btn = container.querySelector('button') as HTMLButtonElement | null
    expect(btn).toBeTruthy()
    expect(btn?.textContent).toContain('赞助')
    expect(btn?.getAttribute('title')).toBe('赞助支持')

    // Initially the dialog is not mounted
    expect(container.querySelector('[role="dialog"]')).toBeNull()

    // 2. Simulate clicking the button to expand the popover
    await act(async () => {
      btn?.click()
      await new Promise((r) => setTimeout(r, 20))
    })

    const dialog = container.querySelector('[role="dialog"]') as HTMLDivElement | null
    expect(dialog).toBeTruthy()

    // 3. Verify the popover contains the key content
    // The project name must be "归一 unyra"
    expect(dialog?.textContent).toContain('归一 unyra')

    // Measured and sincere: firmly no pity-seeking, no deliberate mention of unemployment or anxiety
    expect(dialog?.textContent).not.toContain('失业')
    expect(dialog?.textContent).not.toContain('焦虑')
    expect(dialog?.textContent).toContain('如果你觉得「归一」对你的学习和思考有所帮助')

    // The sponsor QR image exists
    const img = dialog?.querySelector('img')
    expect(img).toBeTruthy()
    expect(img?.getAttribute('alt')).toBe('Maxwell 的赞赏码')

    // Reminder for sponsors to leave a name or contact (one restrained line)
    expect(dialog?.textContent).toContain('赞赏时可备注想留在致谢名单上的称呼或联系方式')

    // 4. Verify the hyperlink button that opens the sponsors list file in-app
    const openSponsorsSpy = vi.spyOn(sponsorDoc, 'openSponsorsTab').mockImplementation(() => {})
    const openDocBtn = Array.from(dialog?.querySelectorAll('button') ?? []).find((b) =>
      b.textContent?.includes('查看赞助者名单与致谢记录'),
    ) as HTMLButtonElement | undefined
    expect(openDocBtn).toBeTruthy()

    act(() => {
      openDocBtn?.click()
    })
    expect(openSponsorsSpy).toHaveBeenCalledTimes(1)

    // 5. Verify the second column: sponsors list, latest sponsor date display, and sort toggle
    expect(dialog?.textContent).toContain('赞助名单')
    expect(dialog?.textContent).toContain('最近赞助日期')
    expect(dialog?.textContent).toContain('2026-11-04')
    expect(dialog?.textContent).toContain('源自 GitHub 官方仓库')

    // Verify the refresh button
    const refreshBtn = Array.from(dialog?.querySelectorAll('button') ?? []).find(
      (b) =>
        b.getAttribute('title')?.includes('GitHub') ||
        b.textContent?.includes('刷新') ||
        b.textContent?.includes('同步'),
    ) as HTMLButtonElement | undefined
    expect(refreshBtn).toBeTruthy()

    // Default descending: the latest sponsor (陈继华, 2026-11-04) comes first, the earliest (瑞宝, 2026-10-27) later
    const sortBtn = Array.from(dialog?.querySelectorAll('button') ?? []).find(
      (b) => b.textContent?.includes('最新') || b.textContent?.includes('最早'),
    ) as HTMLButtonElement | undefined
    expect(sortBtn).toBeTruthy()
    expect(sortBtn?.textContent).toContain('最新在前')

    // Check that under default descending order 陈继华 precedes 瑞宝
    const contentText = dialog?.textContent || ''
    const idxChen = contentText.indexOf('陈继华')
    const idxRui = contentText.indexOf('瑞宝')
    expect(idxChen).toBeGreaterThan(-1)
    expect(idxRui).toBeGreaterThan(-1)
    expect(idxChen).toBeLessThan(idxRui)

    // Click the sort button to toggle to ascending
    act(() => {
      sortBtn?.click()
    })
    expect(sortBtn?.textContent).toContain('最早在前')

    // Check that after ascending order 瑞宝 precedes 陈继华
    const ascContentText = dialog?.textContent || ''
    const ascIdxChen = ascContentText.indexOf('陈继华')
    const ascIdxRui = ascContentText.indexOf('瑞宝')
    expect(ascIdxRui).toBeLessThan(ascIdxChen)

    // Cleanup
    act(() => {
      root.unmount()
    })
    container.remove()
  })
})

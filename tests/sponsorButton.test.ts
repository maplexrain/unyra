// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import SponsorButton from '../src/components/sponsor/SponsorButton'
import * as sponsorDoc from '../src/lib/sponsorDoc'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

describe('SponsorButton 赞助按钮与悬浮赞赏浮层', () => {
  it('正常渲染顶栏赞助按钮，点击后弹出展示赞赏码、最近七天赞助者与详情页入口（不刻意卖惨或提失业）', async () => {
    const dateSpy = vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 10, 9, 12, 0, 0).getTime())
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

    // The sponsor QR image exists
    const img = dialog?.querySelector('img')
    expect(img).toBeTruthy()
    expect(img?.getAttribute('alt')).toBe('Maxwell 的赞赏码')

    // Reminder for sponsors to leave a name or contact (one restrained line)
    expect(dialog?.textContent).toContain('赞赏时可备注想留在致谢名单上的称呼或联系方式')

    // 4. Verify the second column: sponsors list with count + 人, and sort toggle
    const openSponsorsSpy = vi.spyOn(sponsorDoc, 'openSponsorsTab').mockImplementation(() => {})
    expect(dialog?.textContent).toContain('最近七天赞助者')
    expect(dialog?.querySelector('.sponsor-pop__count')?.textContent).toBe('5人')
    expect(dialog?.textContent).not.toContain('最近赞助日期')

    // Only sponsors from the last 7 calendar days (today = 2026-11-09) are listed
    const contentText = dialog?.textContent || ''
    expect(contentText).toContain('陈继华')
    expect(contentText).toContain('14:55:44')
    expect(contentText).not.toContain('你房间的月亮')
    expect(contentText).not.toContain('瑞宝')
    expect(contentText).not.toContain('ZN')

    // Time-formatted names are treated as anonymous, marked with an "匿名" prefix; the old initial avatar badge is gone
    expect(dialog?.querySelector('.sponsor-row__avatar')).toBeNull()
    const anonRow = Array.from(dialog?.querySelectorAll('.sponsor-row') ?? []).find((row) =>
      row.textContent?.includes('14:55:44'),
    )
    expect(anonRow?.querySelector('.sponsor-row__anon')?.textContent).toBe('匿名')

    // Verify the refresh button
    const refreshBtn = Array.from(dialog?.querySelectorAll('button') ?? []).find(
      (b) =>
        b.getAttribute('title')?.includes('GitHub') ||
        b.textContent?.includes('刷新') ||
        b.textContent?.includes('同步'),
    ) as HTMLButtonElement | undefined
    expect(refreshBtn).toBeTruthy()

    // Default descending: 14:55:44 (2026-11-08) comes before 陈继华 (2026-11-04)
    const sortBtn = Array.from(dialog?.querySelectorAll('button') ?? []).find(
      (b) => b.textContent?.includes('最新') || b.textContent?.includes('最早'),
    ) as HTMLButtonElement | undefined
    expect(sortBtn).toBeTruthy()
    expect(sortBtn?.textContent).toContain('最新在前')
    expect(contentText.indexOf('14:55:44')).toBeLessThan(contentText.indexOf('陈继华'))

    // Click the sort button to toggle to ascending
    act(() => {
      sortBtn?.click()
    })
    expect(sortBtn?.textContent).toContain('最早在前')
    const ascContentText = dialog?.textContent || ''
    expect(ascContentText.indexOf('陈继华')).toBeLessThan(ascContentText.indexOf('14:55:44'))

    // 6. Latest sponsorship date is gone; "没有更多了" is gone; view-more entry remains at the bottom of the list
    expect(dialog?.querySelector('.sponsor-pop__latest')).toBeNull()
    expect(dialog?.textContent).not.toContain('没有更多了')

    const endHint = Array.from(dialog?.querySelectorAll('button') ?? []).find((b) =>
      b.textContent?.includes('详情页（sponsors.md）查看更多'),
    ) as HTMLButtonElement | undefined
    expect(endHint).toBeTruthy()
    expect(endHint?.closest('.sponsor-pop__list')).toBeTruthy()
    openSponsorsSpy.mockClear()
    act(() => {
      endHint?.click()
    })
    expect(openSponsorsSpy).toHaveBeenCalledTimes(1)

    // Cleanup
    act(() => {
      root.unmount()
    })
    container.remove()
    dateSpy.mockRestore()
  })
})

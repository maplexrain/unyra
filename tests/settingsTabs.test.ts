// @vitest-environment happy-dom
/**
 * Settings page grouping (tabs.ts).
 *
 * Two product decisions are pinned here because they are one line each in a list and would
 * otherwise drift back silently:
 * 1. the setting-center tab is hidden — every module already has its own named page, and the
 *    center was a second index over the same registry;
 * 2. reminders and notifications are one page — both answer "how does the app call me", so the
 *    old 'reminder' tab must not come back, and a saved tab left on it lands on the merged page
 *    instead of being thrown to the first tab.
 */

import { beforeEach, describe, expect, it } from 'vitest'
import { TABS, loadSavedTab } from '../src/components/settings/tabs'

const STORAGE_KEY = 'moji:settings:tab'

describe('设置页分组', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('设置中心 tab 已隐藏，模块注册表仍由 api.setting.* 使用', () => {
    expect(TABS.some((t) => (t.key as string) === 'center')).toBe(false)
  })

  it('提醒与通知合并为一页，不再有独立的提醒 tab', () => {
    const keys = TABS.map((t) => t.key)
    expect(keys).not.toContain('reminder')
    const merged = TABS.find((t) => t.key === 'notify')
    expect(merged?.label).toBe('Reminders & notifications')
    expect(keys.filter((k) => k === 'notify')).toHaveLength(1)
  })

  it('存档停在旧的提醒页时落到合并页；停在已隐藏的设置中心时回到第一页', () => {
    localStorage.setItem(STORAGE_KEY, 'reminder')
    expect(loadSavedTab()).toBe('notify')
    localStorage.setItem(STORAGE_KEY, 'center')
    expect(loadSavedTab()).toBe('ai')
  })

  it('正常存档照原样恢复', () => {
    localStorage.setItem(STORAGE_KEY, 'plugins')
    expect(loadSavedTab()).toBe('plugins')
  })
})
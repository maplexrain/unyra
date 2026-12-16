/**
 * The basis for the two "agent settings" entry points (reported mixed up by the user on
 * 2026-12-02): the roster avatar / chat settings entry opens **that single agent's own** settings
 * tab (kind = agentProfile), not the cross-agent "global agents" page in the settings panel
 * (kind = settings).
 *
 * Only three facts that prevent the mix-up from recurring are pinned here:
 * 1) The per-agent entry produces a ref of agentProfile + that agent's id;
 * 2) The two have different tab identities (`ap:<id>` vs `set:settings`), so "one global copy" and
 *    "one per agent" do not collide;
 * 3) The global entry still lands only on the single settings tab (basis unchanged; just prevents
 *    someone from casually changing it to open per agent too).
 */
import { describe, expect, it, vi } from 'vitest'
import { openAgentProfileTab, openGlobalAgentSettingsTab, openSettingsTab } from '../src/components/learn/workspace/agentSlotTabs'
import { tabKey, tabTitle } from '../src/learn/tabs'
import { getSettingsSection, setSettingsSection } from '../src/components/settings/section'

describe('两处智能体设置别接串', () => {
  it('头像 / 单智能体入口：按 agent 开 agentProfile 页签，key 是 ap:<id>', () => {
    const openTab = vi.fn()
    openAgentProfileTab(openTab, 'tutor')
    expect(openTab).toHaveBeenCalledWith({ kind: 'agentProfile', agentId: 'tutor' })

    const ref = { kind: 'agentProfile', agentId: 'tutor' } as const
    expect(tabKey(ref)).toBe('ap:tutor')
    // One tab per agent: they do not replace each other
    expect(tabKey({ kind: 'agentProfile', agentId: 'examiner' })).toBe('ap:examiner')
    // It and the settings tab (global agents page) are two separate tabs
    expect(tabKey(ref)).not.toBe(tabKey({ kind: 'settings' }))
  })

  it('全局入口：仍然只落设置页一枚，并把分页切到「全局智能体」', () => {
    const openTab = vi.fn()
    openGlobalAgentSettingsTab(openTab)
    expect(openTab).toHaveBeenCalledWith({ kind: 'settings' })
    expect(getSettingsSection()).toBe('agent')
    // The global one has no agentId at all: it manages cross-agent mechanisms
    expect(tabKey({ kind: 'settings' })).toBe('set:settings')
  })

  it('常规入口：每次都先拨回「常规」，不沿用上次停在的全局智能体分页', () => {
    setSettingsSection('agent')
    const openTab = vi.fn()
    openSettingsTab(openTab)
    expect(openTab).toHaveBeenCalledWith({ kind: 'settings' })
    expect(getSettingsSection()).toBe('general')
  })

  it('页签标题带着这位的显示名，不叫「超级导师设置」', () => {
    const title = tabTitle({ kind: 'agentProfile', agentId: 'tutor' }, () => '随便')
    expect(title).toBe('导师龟 · 智能体设置')
    expect(title).not.toContain('超级导师设置')
  })
})

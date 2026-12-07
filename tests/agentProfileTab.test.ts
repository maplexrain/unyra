/**
 * 两处「智能体设置」的口径（2026-12-02 用户报过接串）：
 * 名册头像 / 聊天设置入口打开的是**单个智能体自己的**设置页签（kind = agentProfile），
 * 不是设置页里那份跨 agent 的「全局智能体」分页（kind = settings）。
 *
 * 这里只钉住三个能防止再串回去的事实：
 * 1）单智能体入口产出的 ref 是 agentProfile + 那位 agent 的 id；
 * 2）两者的页签身份不同（`ap:<id>` vs `set:settings`），所以「全局一份」与「每位一份」不会混；
 * 3）全局入口仍然只落到设置页那一枚（不改口径，只是防止有人顺手把它也改成按 agent 开）。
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
    // 不同 agent 各一枚：不会互相顶替
    expect(tabKey({ kind: 'agentProfile', agentId: 'examiner' })).toBe('ap:examiner')
    // 与设置页那一枚（全局智能体分页）是两枚页签
    expect(tabKey(ref)).not.toBe(tabKey({ kind: 'settings' }))
  })

  it('全局入口：仍然只落设置页一枚，并把分页切到「全局智能体」', () => {
    const openTab = vi.fn()
    openGlobalAgentSettingsTab(openTab)
    expect(openTab).toHaveBeenCalledWith({ kind: 'settings' })
    expect(getSettingsSection()).toBe('agent')
    // 全局那份没有 agentId 可言：它管的是跨 agent 的机制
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

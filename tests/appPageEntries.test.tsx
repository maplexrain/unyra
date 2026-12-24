// @vitest-environment happy-dom
//
// What the two separated app pages (settings / agents) look like (see workspace/AppPageEntries).
// Pins the four rules from 2026-12-02: style consistent with tabs (same moji-tab class + full
// height + active raised to bg-card); when active, **draw the own 2px bottom border** (the tab
// side draws it via the shared glider in the strip; these are not in that strip); settings first,
// agents after; active state comes from outside (reads global activation, lit the same in side-pane mode).
import { describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { AppPageEntries } from '../src/components/learn/workspace/AppPageEntries'
import type { AgentUnreadSummary } from '../src/components/agent/panel/agentUnread'

// React 19's act() needs this flag to recognize "the current environment supports act"; otherwise every case spams a warning to stderr
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

async function renderEntries(
  active: 'settings' | 'agentTeam' | 'knowledge' | null,
  handlers?: {
    onOpenSettings?: () => void
    onOpenAgentTeam?: () => void
    onOpenKnowledge?: () => void
    onOpenUnread?: (entry: AgentUnreadSummary['entries'][number]) => void
    unread?: AgentUnreadSummary
    showUnread?: boolean
    divider?: boolean
    hasGoal?: boolean
  },
) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(
      <AppPageEntries
        active={active}
        onOpenSettings={handlers?.onOpenSettings ?? (() => {})}
        onOpenAgentTeam={handlers?.onOpenAgentTeam ?? (() => {})}
        onOpenKnowledge={handlers?.onOpenKnowledge}
        onOpenUnread={handlers?.onOpenUnread}
        unread={handlers?.unread}
        showUnread={handlers?.showUnread}
        divider={handlers?.divider}
        hasGoal={handlers?.hasGoal}
      />,
    )
  })
  return {
    host,
    entries: [...host.querySelectorAll('[role="tab"]')] as HTMLElement[],
    cleanup: async () => {
      await act(async () => root.unmount())
      host.remove()
    },
  }
}

describe('设置 / 智能体两颗应用页入口', () => {
  it('顺序是「设置、智能体」，两者同在一段里', async () => {
    const { entries, cleanup } = await renderEntries(null)
    expect(entries.map((e) => e.textContent?.trim())).toEqual(['设置', '智能体'])
    expect(entries[0].parentElement).toBe(entries[1].parentElement)
    await cleanup()
  })

  it('外观与页签同一套：moji-tab 类 + 撑满整条栏', async () => {
    const { entries, cleanup } = await renderEntries(null)
    for (const e of entries) {
      expect(e.className).toContain('moji-tab')
      expect(e.className).toContain('h-full')
      // When not lit, it uses the tab's resting base color (not the small icon-button style)
      expect(e.className).toContain('text-ink-soft')
      expect(e.getAttribute('aria-selected')).toBe('false')
    }
    await cleanup()
  })

  it('激活态由外部给：点亮哪一页就抬哪一枚，并带上画下边框的那个类', async () => {
    for (const kind of ['settings', 'agentTeam'] as const) {
      const { entries, cleanup } = await renderEntries(kind)
      const lit = entries.find((e) => e.textContent?.trim() === (kind === 'settings' ? '设置' : '智能体'))
      const dim = entries.find((e) => e !== lit)
      expect(lit!.getAttribute('aria-selected')).toBe('true')
      expect(lit!.className).toContain('bg-card')
      // The bottom border is drawn by workspace.css's .moji-app-entry[aria-selected='true']::after,
      // so what's pinned here is "carries this name, and aria-selected really is true"
      expect(lit!.className).toContain('moji-app-entry')
      expect(lit!.className).toContain('relative')
      expect(dim!.getAttribute('aria-selected')).toBe('false')
      expect(dim!.className).toContain('moji-app-entry')
      await cleanup()
    }
  })

  it('设置与智能体的图标统一跟随入口文字色，不再各自分色', async () => {
    const { entries, cleanup } = await renderEntries(null)
    expect(entries[0].querySelector('svg')).not.toBeNull()
    expect(entries[1].querySelector('svg')).not.toBeNull()
    expect(entries[0].querySelector('.text-amber-500')).toBeNull()
    expect(entries[1].querySelector('.text-emerald-500')).toBeNull()
    await cleanup()
  })

  it('后面那条细线可以与文档页签无关（副栏形态下顶栏只剩这两颗，不给它）', async () => {
    const withDivider = await renderEntries(null)
    // One entry block + one thin line
    expect(withDivider.entries[0].parentElement!.parentElement!.children.length).toBe(2)
    await withDivider.cleanup()

    const without = await renderEntries(null, { divider: false })
    expect(without.entries[0].parentElement!.parentElement!.children.length).toBe(1)
    await without.cleanup()
  })

  it('没有打开的目标时不画智能体那颗：设置页与目标无关，一直留着', async () => {
    const withGoal = await renderEntries(null, { hasGoal: true })
    expect(withGoal.entries.map((e) => e.textContent?.trim())).toEqual(['设置', '智能体'])
    await withGoal.cleanup()

    const noGoal = await renderEntries(null, { hasGoal: false })
    expect(noGoal.entries.map((e) => e.textContent?.trim())).toEqual(['设置'])
    await noGoal.cleanup()
  })

  it('点哪一枚就开哪一页', async () => {
    const onOpenSettings = vi.fn()
    const onOpenAgentTeam = vi.fn()
    const { entries, cleanup } = await renderEntries(null, { onOpenSettings, onOpenAgentTeam })
    await act(async () => {
      entries[0].click()
      entries[1].click()
    })
    expect(onOpenSettings).toHaveBeenCalledTimes(1)
    expect(onOpenAgentTeam).toHaveBeenCalledTimes(1)
    await cleanup()
  })

  it('有目标时在智能体右侧给「释义」，点击开释义页', async () => {
    const onOpenKnowledge = vi.fn()
    const { entries, cleanup } = await renderEntries(null, { onOpenKnowledge })
    expect(entries.map((e) => e.textContent?.trim())).toEqual(['设置', '智能体', '释义'])
    await act(async () => {
      entries[2].click()
    })
    expect(onOpenKnowledge).toHaveBeenCalledTimes(1)
    await cleanup()
  })

  it('点未读里的某一位，把这一条交给上层去开对应对话', async () => {    const onOpenUnread = vi.fn()
    const entry = {
      key: 'name:导师龟',
      name: '导师龟',
      count: 2,
      lastAt: 10,
      avatarId: 'turtle-tutor',
      target: { kind: 'conversation' as const, goalId: 'g1', conversationId: 'cv:tutor:g1' },
    }
    const unread: AgentUnreadSummary = { total: 2, entries: [entry], latestAt: 10 }
    const { entries, cleanup } = await renderEntries(null, { onOpenUnread, unread, showUnread: true })

    await act(async () => {
      entries[1].dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    })
    const tip = document.querySelector('[data-agent-unread-tip]') as HTMLElement | null
    expect(tip).not.toBeNull()
    const row = tip!.querySelector('button') as HTMLButtonElement
    expect(row.textContent).toContain('导师龟')

    await act(async () => row.click())
    expect(onOpenUnread).toHaveBeenCalledWith(entry)
    expect(document.querySelector('[data-agent-unread-tip]')).toBeNull()
    await cleanup()
  })
})

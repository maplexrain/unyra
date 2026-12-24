// @vitest-environment happy-dom
/**
 * The `agent.strategy` setting bubble: the agent posts it, and the user can adjust the selected
 * strategy right inside the bubble form.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it } from 'vitest'
import { SettingBubble } from '../src/components/agent/panel/SettingBubble'
import { loadAgentSettings } from '../src/agent/settings'
import { AGENT_STRATEGY_SETTING_ID } from '../src/agent/strategy'
import { hydrateUserSettings } from '../src/lib/userSettings'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Agent 策略设置气泡', () => {
  beforeEach(async () => {
    await hydrateUserSettings(null)
  })

  it('按当前 Agent 渲染 role/work 策略下拉，并在手调后写回 profile', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(
        createElement(SettingBubble, {
          actorName: '导师龟',
          setting: {
            id: 's1',
            moduleId: AGENT_STRATEGY_SETTING_ID,
            moduleTitle: '智能体策略',
            description: '把语气切换得更简洁',
            patch: { role: { persona: 'concise' } },
            status: 'applied',
            agentId: 'tutor',
          },
        }),
      )
    })

    expect(host.querySelector('[data-agent-strategy-form]')).toBeTruthy()
    const select = host.querySelector<HTMLSelectElement>('[data-agent-strategy-class="role:persona"]')
    expect(select).toBeTruthy()
    expect(select!.value).toBe('standard')

    await act(async () => {
      if (!select) return
      select.value = 'adhd'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(loadAgentSettings().profiles?.tutor?.strategies?.role[0].selected).toBe('adhd')

    await act(async () => root.unmount())
    host.remove()
  })
})
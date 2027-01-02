// @vitest-environment happy-dom
/**
 * Regression coverage for the "Element type is invalid ... AgentAvatarGlyph" crash:
 * - an external agent created with a catalog avatar id (e.g. 'spark') must keep that id
 *   instead of turning it into a user image path;
 * - unknown/external agents in the working stack and glyph must fall back to a valid icon.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { AgentAvatarGlyph } from '../src/components/learn/agent-team/AgentAvatarGlyph'
import { WorkingAgentStack } from '../src/components/agent/panel/WorkingAgentStack'
import { useAgentRosterDisplay } from '../src/components/learn/workspace/agentRosterDisplay'
import { DEFAULT_AGENT_SETTINGS } from '../src/agent/settings'
import type { ExternalAgentConfig } from '../src/agent/externalAgentStore'
import type { AgentTeamMode } from '../src/components/learn/agent-team/conversationList'

const roots: Array<ReturnType<typeof createRoot>> = []
const host = () => {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  roots.push(root)
  return { el, root }
}

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
  document.body.innerHTML = ''
})

function DisplayProbe({
  agents,
  onValue,
}: {
  agents: ExternalAgentConfig[]
  onValue: (value: ReturnType<typeof useAgentRosterDisplay>) => void
}) {
  onValue(useAgentRosterDisplay(DEFAULT_AGENT_SETTINGS, agents))
  return null
}

describe('external agent avatar fallback', () => {
  it('keeps catalog avatar ids for external agents in the roster display', () => {
    const { root } = host()
    let value: ReturnType<typeof useAgentRosterDisplay> | null = null
    act(() => {
      root.render(
        createElement(DisplayProbe, {
          agents: [{ id: 'coach', name: 'Coach', avatar: 'spark' }],
          onValue: (next) => {
            value = next
          },
        }),
      )
    })
    expect(value!.agentAvatarIds.coach).toBe('spark')
  })

  it('renders WorkingAgentStack and AgentAvatarGlyph for unknown agents without throwing', () => {
    const { el, root } = host()
    act(() => {
      root.render(
        createElement('div', null, [
          createElement(WorkingAgentStack, {
            key: 'working',
            agents: [{ id: 'coach' as AgentTeamMode, name: 'Coach' }],
          }),
          createElement(AgentAvatarGlyph, { key: 'glyph', avatarId: 'agents/coach/spark' }),
        ]),
      )
    })
    expect(el.querySelector('[data-working-agents]')).not.toBeNull()
    expect(el.querySelector('svg')).not.toBeNull()
  })
})

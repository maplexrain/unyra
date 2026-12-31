/**
 * Two view tabs at the top of the agent panel: chat / mind.
 *
 * The browser 'web page' is no longer a third view in the agent panel (user direction,
 * 2026-12-04): the agent's browser is a single web tab inside the document area (owned by the
 * agent, scoped per agent id), not a second browser instance hanging in the chat panel. So
 * only chat / mind remain here.
 */
import { Brain, MessageSquare } from 'lucide-react'
import { t } from '../../../i18n'
import { SessionSwitcher } from './SessionSwitcher'
import type { SessionMenu } from './sessionMenuTypes'

export type AgentPanelTab = 'chat' | 'mind'

export function AgentViewTabs({
  active,
  onSelect,
  sessionMenu,
}: {
  active: AgentPanelTab
  onSelect: (tab: AgentPanelTab) => void
  /** Current-session switcher at the left of the Chat / Thinking tabs */
  sessionMenu?: SessionMenu
}) {
  const tabs: AgentPanelTab[] = ['chat', 'mind']
  return (
    <div className="flex shrink-0 items-center gap-1 px-3 py-1.5">
      {sessionMenu ? <SessionSwitcher menu={sessionMenu} /> : null}
      {tabs.map((tab) => {
        const on = active === tab
        return (
          <button
            key={tab}
            type="button"
            onClick={() => onSelect(tab)}
            aria-pressed={on}
            data-agent-view-tab={tab}
            className={
              'flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11.5px] transition ' +
              (on
                ? 'bg-ink-strong text-paper'
                : 'text-ink-faint hover:bg-line/50 hover:text-ink-strong')
            }
          >
            {tab === 'chat' ? <MessageSquare size={12} className="shrink-0" /> : <Brain size={12} className="shrink-0" />}
            {tab === 'chat' ? t('Chat') : t('Thinking')}
          </button>
        )
      })}
    </div>
  )
}

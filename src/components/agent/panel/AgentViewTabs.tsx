/**
 * 智能体面板顶部的两个视图入口：对话 / 思维。
 *
 * 浏览器的「网页」不再是智能体面板里的第三个视图——用户口径（2026-12-04）：
 * agent 的浏览器就是**文档区里的一枚网页页签**（所有权归 agent，作用域按 agent id 隔离），
 * 不再在聊天面板里挂第二个浏览器实例。所以这里只剩 chat / mind。
 */
import { Brain, MessageSquare } from 'lucide-react'
import { t } from '../../../i18n'

export type AgentPanelTab = 'chat' | 'mind'

export function AgentViewTabs({
  active,
  onSelect,
}: {
  active: AgentPanelTab
  onSelect: (tab: AgentPanelTab) => void
}) {
  const tabs: AgentPanelTab[] = ['chat', 'mind']
  return (
    <div className="flex shrink-0 items-center gap-1 px-3 py-1.5">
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
            {tab === 'chat' ? t('对话') : t('思维')}
          </button>
        )
      })}
    </div>
  )
}

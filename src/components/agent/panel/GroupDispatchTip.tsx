/**
 * 群聊无 @ 时的「派给谁」静默询问条。
 *
 * 消息已经落在群里（不挡发送、不开弹窗），只在输入框上方浮一条轻提示：
 * 选人回车即可投给他；不理会就等倒计时走完，交给群消息调度 agent 自动派发。
 * 从 GroupChatPanel 抽成独立组件，主文件不再膨胀（文件体积门禁）。
 */
import { useEffect, useState } from 'react'
import { CornerDownLeft, MessageSquare, Sparkles } from 'lucide-react'
import { AgentAvatarGlyph } from '../../learn/agent-team/AgentAvatarGlyph'
import { AGENT_ROSTER_META } from '../../learn/agent-team/agentRoster'
import type { AgentTeamMode } from '../../learn/agent-team/conversationList'
import { t } from '../../../i18n'
import type { GroupChatAgent } from './GroupChatPanel'

export function GroupDispatchTip({
  agents,
  pickIndex,
  waitMs,
  onPick,
  onAuto,
}: {
  agents: GroupChatAgent[]
  /** 键盘高亮的那一行（面板控制 ↑↓） */
  pickIndex: number
  /** 倒计时总时长：走完就自动派发 */
  waitMs: number
  onPick: (agent: GroupChatAgent) => void
  /** 用户主动交回 AI：跳过剩余等待 */
  onAuto: () => void
}) {
  const [left, setLeft] = useState(() => Math.ceil(waitMs / 1000))
  // 只负责每秒递减：换一条待派发消息时由父级 key 重新挂载，倒计时自然从头开始。
  useEffect(() => {
    const id = window.setInterval(() => {
      setLeft((n) => (n > 1 ? n - 1 : n))
    }, 1000)
    return () => window.clearInterval(id)
  }, [])

  return (
    <div
      data-group-dispatch-ask
      className="moji-bloom-up-in absolute bottom-full left-0 right-0 z-30 mb-2 overflow-hidden rounded-2xl border border-line-strong bg-card/95 shadow-[0_16px_48px_rgba(0,0,0,0.18)] backdrop-blur-xl"
    >
      <div className="flex items-center gap-1.5 border-b border-line/50 px-3 py-1.5">
        <Sparkles size={12} className="shrink-0 text-seal" />
        <span className="text-[11.5px] font-medium text-ink">{t('这条消息派给谁？')}</span>
        <span data-dispatch-countdown className="ml-auto shrink-0 tabular-nums text-[10px] text-ink-faint">
          {t('{0} 秒后交给调度', left)}
        </span>
      </div>
      <div className="max-h-[188px] overflow-y-auto p-1">
        {agents.map((agent, i) => {
          const meta = AGENT_ROSTER_META[agent.id as AgentTeamMode]
          return (
            <button
              key={agent.id}
              type="button"
              data-dispatch-agent={agent.id}
              // 保持输入框焦点：鼠标点选不该先触发 blur 把提示收掉
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPick(agent)}
              className={
                'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition ' +
                (i === pickIndex ? 'bg-seal/10' : 'hover:bg-line/25')
              }
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full border border-line/60">
                <AgentAvatarGlyph
                  avatarId={agent.avatarId}
                  fallback={meta?.fallbackIcon ?? MessageSquare}
                  size={13}
                  imgSize={24}
                  imgClassName="h-6 w-6 rounded-full"
                />
              </span>
              <span className="min-w-0 flex-1">
                <span className={'block truncate text-[12px] font-medium ' + (meta?.nameClass ?? 'text-ink')}>
                  {agent.name}
                </span>
                {agent.duty?.trim() ? (
                  <span className="block truncate text-[10px] text-ink-faint">{agent.duty}</span>
                ) : null}
              </span>
              {agent.running ? (
                <span className="shrink-0 text-[10px] text-amber-600">{t('运行中')}</span>
              ) : null}
              {i === pickIndex ? (
                <CornerDownLeft size={12} className="shrink-0 text-ink-faint" aria-hidden="true" />
              ) : null}
            </button>
          )
        })}
      </div>
      <div className="flex items-center gap-1.5 border-t border-line/50 px-3 py-1">
        <span className="text-[10px] text-ink-faint">{t('↑↓ 选择 · Enter 确认 · Esc 交给调度')}</span>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onAuto}
          className="ml-auto shrink-0 rounded-md px-1.5 py-0.5 text-[10px] text-ink-faint transition hover:bg-line/30 hover:text-ink"
        >
          {t('交给调度')}
        </button>
      </div>
    </div>
  )
}

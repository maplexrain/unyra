/**
 * 被分离出页签列表的两颗应用入口：设置 / 智能体。
 *
 * 它们是**应用级页面**，不是文档页签：不跟文档页签一起滚动、不被右键「全部关闭」扫到、
 * 不被拖来拖去，也**不随页签栏换落点**——页签栏在副栏形态下整条搬进副栏，这两颗留在
 * 顶栏原地（用户 2026-12-02：「不要跟着 tab 栏跑」）。
 *
 * 但外观要和页签**一模一样**（用户同一条口径的第二半）：同一个 `moji-tab` 类、同样的满栏
 * 高度、同样的图标 + 标题、激活时同样抬 `bg-card`、同样在激活时画 2px 的下边框
 * （页签那边由整条栏共用的 glider 画，这里只有静态一颗，所以自己画——见 workspace.css
 * 的 .moji-app-entry）。后面跟一条与「固定页签 / 普通页签」同款的细线，说明「这两页
 * 和后面那批文档不是一类」。
 *
 * 摆放：由 GroupBody 算好后 portal 进顶栏中段的页签槽，排在页签栏**前面**（栏首）。
 * 顶栏形态与副栏形态都只画这一份：副栏里的那条栏只有文档页签。
 */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Bot, Library, Settings2, Users } from 'lucide-react'
import { t } from '../../../i18n'
import type { AgentUnreadEntry, AgentUnreadSummary } from '../../agent/panel/agentUnread'
import type { TabRef } from '../../../learn/types'
import { AgentAvatarGlyph } from '../agent-team/AgentAvatarGlyph'

const TIP_WIDTH = 268
const TIP_GAP = 2
const TIP_CLOSE_DELAY = 220

export type AppPageKind = 'settings' | 'agentTeam' | 'knowledge'

/** 当前激活页签落在哪一枚应用入口上（副栏形态仍看全局激活） */
export function appPageKindOfTab(ref: TabRef | null | undefined): AppPageKind | null {
  if (ref?.kind === 'settings') return 'settings'
  if (ref?.kind === 'agentTeam') return 'agentTeam'
  if (ref?.kind === 'knowledge') return 'knowledge'
  return null
}

export interface AppPageEntriesProps {
  /** 哪一页正显示着；null = 这两页都没显示。副栏形态下全局激活仍是智能体页，照常点亮 */
  active: AppPageKind | null
  onOpenSettings: () => void
  onOpenAgentTeam: () => void
  onOpenKnowledge?: () => void
  /** 后面还跟不跟一条与文档页签分开的细线：副栏形态下顶栏只剩这两颗，后面没东西可分隔 */
  divider?: boolean
  /**
   * 当前有没有打开的目标：智能体页是「对着某个目标聊」，没有目标时它没有意义，
   * 这颗入口就不画（设置页与目标无关，一直留着）。
   */
  hasGoal?: boolean
  /** 全局未读摘要：只在「不在智能体页」时交给这里显示 */
  unread?: AgentUnreadSummary
  /** 当前是否该显示未读：不在智能体页且确实有未读 */
  showUnread?: boolean
  /** 点未读里的某一位：跳到智能体页并打开它对应的对话/群聊消息 */
  onOpenUnread?: (entry: AgentUnreadEntry) => void
}

/** 与 TabStrip 里的页签同一套外观：高度撑满整条栏、图标 + 标题、激活时抬底色 */
function entryClass(on: boolean): string {
  return (
    'moji-tab moji-app-entry moji-press relative flex h-full shrink-0 cursor-pointer items-center gap-1.5 px-1.5 text-[12px] select-none ' +
    (on ? 'z-10 bg-card font-medium text-ink-strong' : 'text-ink-soft hover:bg-line/50 hover:text-ink')
  )
}

/** 知识库是新页签，保留常规左右内边距；设置与智能体按要求收窄 */
function knowledgeEntryClass(on: boolean): string {
  return (
    'moji-tab moji-app-entry moji-press relative flex h-full shrink-0 cursor-pointer items-center gap-1.5 px-2.5 text-[12px] select-none ' +
    (on ? 'z-10 bg-card font-medium text-ink-strong' : 'text-ink-soft hover:bg-line/50 hover:text-ink')
  )
}

export function AppPageEntries({
  active,
  onOpenSettings,
  onOpenAgentTeam,
  onOpenKnowledge,
  divider = true,
  hasGoal = true,
  unread,
  showUnread = false,
  onOpenUnread,
}: AppPageEntriesProps) {
  const unreadTotal = unread?.total ?? 0
  const unreadEntries = unread?.entries ?? []
  const badgeText = unreadTotal > 99 ? '99+' : String(unreadTotal)
  const [tipAt, setTipAt] = useState<{ left: number; top: number } | null>(null)
  const closeTimer = useRef<number | null>(null)
  const canShowTip = showUnread && unreadTotal > 0

  const cancelClose = (): void => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
  }

  const closeSoon = (): void => {
    cancelClose()
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null
      setTipAt(null)
    }, TIP_CLOSE_DELAY)
  }

  useEffect(
    () => () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
    },
    [],
  )

  const openTip = (node: HTMLElement): void => {
    if (!canShowTip) return
    cancelClose()
    const rect = node.getBoundingClientRect()
    setTipAt({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - TIP_WIDTH - 8)),
      top: rect.bottom + TIP_GAP,
    })
  }
  return (
    <>
      <div className="flex h-full shrink-0 items-stretch gap-[3px] pl-2">
        <button
          type="button"
          role="tab"
          aria-selected={active === 'settings'}
          title={t('设置')}
          onClick={onOpenSettings}
          className={entryClass(active === 'settings')}
        >
          <span className="shrink-0 text-amber-500 dark:text-amber-400"><Settings2 size={14} className="shrink-0" /></span>
          <span className="truncate">{t('设置')}</span>
        </button>
        {hasGoal && (
          <button
            type="button"
            role="tab"
            aria-selected={active === 'agentTeam'}
            title={
              canShowTip
                ? t('智能体 · {0} 条未读消息', unreadTotal)
                : t('智能体')
            }
            onClick={onOpenAgentTeam}
            onMouseEnter={(event) => openTip(event.currentTarget)}
            onMouseLeave={closeSoon}
            className={entryClass(active === 'agentTeam')}
          >
            <span className="relative shrink-0 text-emerald-500 dark:text-emerald-400">
              <Bot size={14} className="shrink-0" />
              {canShowTip && (
                <span
                  aria-hidden
                  className="pointer-events-none absolute -right-2.5 -top-2 flex min-w-[14px] items-center justify-center rounded-full bg-red-500 px-1 text-[9px] font-semibold leading-[14px] text-white shadow-[0_0_0_2px_var(--color-card)] animate-pulse"
                >
                  {badgeText}
                </span>
              )}
            </span>
            <span className="truncate">{t('智能体')}</span>
          </button>
        )}
        {hasGoal && onOpenKnowledge && (
          <button
            type="button"
            role="tab"
            aria-selected={active === 'knowledge'}
            title={t('释义')}
            onClick={onOpenKnowledge}
            className={knowledgeEntryClass(active === 'knowledge')}
          >
            <span className="shrink-0 text-sky-600 dark:text-sky-400"><Library size={14} className="shrink-0" /></span>
            <span className="truncate">{t('释义')}</span>
          </button>
        )}

        {canShowTip &&
          tipAt &&
          createPortal(
            <div
              role="tooltip"
              data-agent-unread-tip=""
              style={{ left: tipAt.left, top: tipAt.top }}
              onMouseEnter={cancelClose}
              onMouseLeave={closeSoon}
              className="no-drag fixed z-[120] w-[268px] overflow-hidden rounded-md border border-line-strong/80 bg-card/98 text-left shadow-[0_10px_28px_rgba(31,27,23,0.22)] backdrop-blur"
            >
              <div className="flex items-center gap-2 border-b border-line/60 px-3 py-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-seal/12 text-seal-deep">
                  <Users size={12} />
                </span>
                <div className="min-w-0">
                  <div className="text-[11.5px] font-semibold text-ink-strong">
                    {t('{0} 条未读消息', unreadTotal)}
                  </div>
                  <div className="text-[10px] text-ink-faint">{t('智能体正在找你')}</div>
                </div>
                <span className="ml-auto h-2 w-2 shrink-0 rounded-full bg-red-500 animate-pulse" />
              </div>
              <div className="max-h-[220px] overflow-y-auto p-1">
                {unreadEntries.slice(0, 8).map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    onClick={() => {
                      setTipAt(null)
                      if (onOpenUnread) onOpenUnread(entry)
                      else onOpenAgentTeam()
                    }}
                    className="flex h-8 w-full cursor-pointer items-center gap-2 rounded px-2 text-left text-[11px] text-ink-soft transition-colors hover:bg-line/45 hover:text-ink-strong"
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full bg-line/40">
                      <AgentAvatarGlyph
                        avatarId={entry.avatarId}
                        fallback={Bot}
                        size={13}
                        imgSize={24}
                        imgClassName="h-6 w-6 rounded-full"
                      />
                    </span>
                    <span className="min-w-0 flex-1 truncate">{entry.name || t('智能体')}</span>
                    <span className="shrink-0 rounded-full bg-red-500/10 px-1.5 text-[10px] font-medium text-red-500">
                      {t('{0} 条', entry.count)}
                    </span>
                  </button>
                ))}
                {unreadEntries.length > 8 && (
                  <div className="px-2 py-1.5 text-[10px] text-ink-faint">
                    {t('还有 {0} 位发送者', unreadEntries.length - 8)}
                  </div>
                )}
              </div>
            </div>,
            document.body,
          )}
      </div>
      {/* 应用页与文档页签之间的细线：与「固定页签 / 普通页签」那条同款 */}
      {divider && (
        <div className="flex shrink-0 items-center px-0.5 self-stretch">
          <span aria-hidden="true" className="h-4 w-px bg-line-strong/60" />
        </div>
      )}
    </>
  )
}

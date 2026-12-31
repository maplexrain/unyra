/**
 * The role **chat layer**: draws only 'user ↔ current role' private-chat messages.
 *
 * The viewpoint is the **current user**, not the role: the user's own words are on the right,
 * agent replies on the left. Names and avatars come from the app's real identity modules —
 * users go through user/profile, agents through agent profile; each message finds its role
 * avatar by `from.id`, the current tab's avatar cannot be applied uniformly.
 *
 * The private-chat layer no longer shows the Agent channel's internal handoffs; that belongs to
 * the mind layer, and group chat has its own group page. Tool, thinking and work internal
 * processes do not enter here either.
 */
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AskAnswers } from '../../../agent/tools'
import { MessageSquare, UserRound } from 'lucide-react'
import type { ChannelMessage, ChannelPeer } from '../../../agent/types'
import { AGENT_ROLE_IDS, DEFAULT_AGENT_NAME } from '../../../agent/agentProfile'
import { t } from '../../../i18n'
import { displayName } from '../../../user/profile'
import { activeUser } from '../../../user/store'
import UserAvatar from '../../user/UserAvatar'
import { AGENT_ROSTER_META } from '../../learn/agent-team/agentRoster'
import { AgentAvatarGlyph } from '../../learn/agent-team/AgentAvatarGlyph'
import { BubbleBody } from './BubbleBody'
import { AskBubble } from './AskBubble'
import { SettingBubble } from './SettingBubble'
import { ChannelAttachments, ChannelExtraBlock } from './ChannelExtras'
import { ChannelQuoteChip, quoteInfoOf, stripChannelQuoteBlock } from './ChannelQuoteChip'
import { DeliveryBlock } from './DeliveryBlock'
import { MessageSuggestions } from './MessageSuggestions'
import { stripDeliveryManifest } from '../../../agent/delivery'
import { MessageMediaGrid } from './MessageMedia'
import { MessageTags } from './MessageTags'
import { isVideoFile } from './messageMediaLayout'
import { useRecentWindow } from './useRecentWindow'
import { groupAgentMessages } from './messageStack'
import { MessageCardStack } from './MessageCardStack'
import { type WorkInlineSource } from '../../../lib/workInline'
import type { AgentTeamMode } from '../../learn/agent-team/conversationList'
import { WorkDock, type WorkDockActions } from './WorkDock'
import { useAgentSettingsCardRenderer } from './agentSettingsMessage'
import { WebPageMessageCard } from './webPageMessage'
import { WebPageTabsMessageCard } from './webPageTabsMessage'
import { InteractiveMessageBubble } from './InteractiveMessageBubble'
import { userMentionLabels, userMentionNames } from './mentionNames'
import { BubbleTail } from './BubbleTail'
import { ChannelEmptyAvatar } from './ChannelEmptyAvatar'

function peerName(peer: ChannelPeer | undefined, fallback: string): string {
  return peer?.name?.trim() || fallback
}

export function RoleChatView({
  channels,
  agentName,
  agentAvatarId,
  agentVoice = 'tutor',
  /** Whether the current role is working; 'working / idle' shows after the private-chat bubble name */
  agentRunning,
  agentNames,
  agentAvatars,
  resetKey = '',
  onAskSubmit,
  onAskCancel,
  onAskExpire,
  onAskHover,
  onOpenFile,
  onSuggest,
  onOpenWebPage,
  work,
  workActions,
}: {
  channels: ChannelMessage[]
  /** Current role display name (real name after agent profile override) */
  agentName: string
  /** Current role avatar id (AGENT_AVATARS directory) */
  agentAvatarId?: string
  /** The fallback avatar must follow the role */
  agentVoice?: string
  /** Current role work state; true = working, false = idle, undefined = hidden */
  agentRunning?: boolean
  /** Display names of all roles: a private chat may contain replies from another role; the name is taken by from.id */
  agentNames?: Partial<Record<string, string>>
  /** Avatar ids of all roles: same reason, the current tab's avatar cannot be applied uniformly */
  agentAvatars?: Partial<Record<string, string>>
  /** Reset the recent window on session switch */
  resetKey?: string
  onAskSubmit?: (askId: string, answers: AskAnswers) => void
  onAskCancel?: (askId: string) => void
  onAskExpire?: (askId: string) => void
  onAskHover?: (askId: string, hovering: boolean) => void
  /** Open a local file from the delivery component */
  onOpenFile?: (pathOrRel: string, title?: string) => void
  /** Click the next-step suggestion under the bubble: fill the composer and auto-send along the current private-chat channel */
  onSuggest?: (text: string) => void
  /** Open an embedded web page (agent-browser bubble) in the document-area tab */
  onOpenWebPage?: (url: string, tabId?: string) => void
  /** All works and live output under the current role conversation: data source for the WorkDock at the message list end */
  work?: WorkInlineSource
  /** WorkDock pause / stop / start / delete */
  workActions?: WorkDockActions
}) {
  const user = activeUser()
  const userName = user ? displayName(user.profile, t('Unnamed user')) : t('Unnamed user')

  /** Resolution roster for @ in the bubble: current role real name + all roles' profiles / default names */
  const mentionNames = useMemo(() => {
    const names: string[] = [...userMentionNames(userName), agentName.trim()]
    for (const id of AGENT_ROLE_IDS) {
      const custom = agentNames?.[id]?.trim()
      if (custom) names.push(custom)
      names.push(t(DEFAULT_AGENT_NAME[id]), DEFAULT_AGENT_NAME[id])
    }
    return [...new Set(names.filter(Boolean))]
  }, [agentName, agentNames, userName])
  /** `@user` is the placeholder the prompts use: the bubble shows the nickname instead of the token */
  const mentionLabels = useMemo(() => userMentionLabels(userName), [userName])

  const rootRef = useRef<HTMLDivElement>(null)
  const quoteFlashTimer = useRef<number | null>(null)
  const [quoteFocus, setQuoteFocus] = useState<{ id: string; index: number } | null>(null)
  const [quoteFlashId, setQuoteFlashId] = useState<string | null>(null)

  /** The private-chat layer keeps only the user channel: Agent-channel internal handoffs do not appear here */
  const allVisible = useMemo(() => channels.filter((m) => m.kind === 'user'), [channels])
  const { start, hasOlder, sentinelRef } = useRecentWindow(
    allVisible.length,
    resetKey,
    quoteFocus?.index ?? -1,
  )
  const visible = allVisible.slice(start)
  const channelById = useMemo(() => new Map(allVisible.map((m) => [m.id, m])), [allVisible])
  const renderAgentSettings = useAgentSettingsCardRenderer()

  useEffect(() => () => {
    if (quoteFlashTimer.current !== null) window.clearTimeout(quoteFlashTimer.current)
  }, [])

  useEffect(() => {
    setQuoteFocus(null)
    setQuoteFlashId(null)
  }, [resetKey])

  /** The quoted target may fall outside the recent window: expand the window to it first, then scroll + flash once. */
  useEffect(() => {
    if (!quoteFocus) return
    const root = rootRef.current
    const target = root?.querySelector<HTMLElement>(`[data-message-id="${quoteFocus.id}"]`)
    if (!target) return
    target.scrollIntoView({ block: 'center', behavior: 'smooth' })
    setQuoteFlashId(quoteFocus.id)
    setQuoteFocus(null)
    if (quoteFlashTimer.current !== null) window.clearTimeout(quoteFlashTimer.current)
    quoteFlashTimer.current = window.setTimeout(() => setQuoteFlashId(null), 1200)
  }, [quoteFocus, start])

  const jumpToQuote = (id: string) => {
    const index = allVisible.findIndex((m) => m.id === id)
    if (index < 0) return
    setQuoteFocus({ id, index })
  }

  const roleIdOf = (m: ChannelMessage): AgentTeamMode | null => {
    const id = m.from.kind === 'role' ? m.from.id : ''
    return (id || null) as AgentTeamMode | null
  }

  const metaOf = (m: ChannelMessage) => {
    const id = roleIdOf(m)
    return id ? AGENT_ROSTER_META[id] : undefined
  }

  const nameOf = (m: ChannelMessage): string => {
    if (m.kind === 'user' && m.direction === 'in') return userName
    const id = roleIdOf(m)
    if (id) return agentNames?.[id]?.trim() || peerName(m.from, agentName)
    return agentName
  }

  const nameClassOf = (m: ChannelMessage): string => {
    if (m.kind === 'user' && m.direction === 'in') return 'text-ink-strong'
    return metaOf(m)?.nameClass ?? 'text-ink-strong'
  }

  const avatarOf = (m: ChannelMessage) => {
    if (m.kind === 'user' && m.direction === 'in') {
      if (user) {
        return (
          <UserAvatar
            profile={user.profile}
            size={46}
            seed={user.id}
            className="mt-1.5 ring-1 ring-line/70"
          />
        )
      }
      return (
        <span className="mt-1.5 flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-line/70 text-ink-faint">
          <UserRound size={20} />
        </span>
      )
    }
    const id = roleIdOf(m)
    const meta = metaOf(m)
    const fallback = meta?.fallbackIcon ?? MessageSquare
    return (
      <span
        className={
          'mt-1.5 flex h-[46px] w-[46px] shrink-0 items-center justify-center overflow-hidden rounded-full border ' +
          (meta?.avatarClass ?? 'border-line/70 bg-line/45 text-ink-soft')
        }
      >
        <AgentAvatarGlyph
          avatarId={(id ? agentAvatars?.[id] : undefined) ?? agentAvatarId}
          fallback={fallback}
          size={21}
          imgSize={46}
          imgClassName="h-[46px] w-[46px] rounded-full"
        />
      </span>
    )
  }

  /**
   * Recipient above the bubble, `> xxx`: user-to-current-role uses the role's real name;
   * agent-to-user uses the user's nickname; other internal Agent-channel people no longer show
   * in a private chat.
   */
  const recipientOf = (m: ChannelMessage): string => {
    if (m.to.kind === 'user') return userName
    if (m.to.kind === 'role') {
      if (m.to.id === agentVoice) return agentName
      const id = m.to.id as AgentTeamMode
      return agentNames?.[id]?.trim() || peerName(m.to, t('Another role'))
    }
    return peerName(m.to, t('Group'))
  }

  const renderMessageRow = (m: ChannelMessage, stacked = false, footer?: ReactNode) => {
    const mine = m.kind === 'user' && m.direction === 'in'
    const bubbleBg = mine ? 'bg-bubble-user text-ink-strong' : 'bg-bubble-agent text-ink'
    const hasMedia = Boolean(
      m.attachments?.images?.length || (m.attachments?.files ?? []).some((f) => isVideoFile(f)),
    )
    const bubbleVisible = Boolean(m.text.trim() || hasMedia || m.delivery || m.quoteMessageId)
    const bubble = m.ask ? (
      <div className="relative w-full">
        {stacked ? null : <BubbleTail side={mine ? 'right' : 'left'} tone="agent" bordered />}
        <AskBubble
          ask={m.ask}
          actorName={nameOf(m)}
          onSubmit={onAskSubmit ? (answers) => onAskSubmit(m.ask!.id, answers) : undefined}
          onCancel={onAskCancel ? () => onAskCancel(m.ask!.id) : undefined}
          onExpire={onAskExpire ? () => onAskExpire(m.ask!.id) : undefined}
          onHover={onAskHover ? (hovering) => onAskHover(m.ask!.id, hovering) : undefined}
        />
      </div>
    // Agent settings ride in as a render-only message: the row supplies avatar + name, the card
    // supplies the panel. No store, no model context, gone as soon as the host closes it.
    ) : m.agentSettings ? (
      <div data-agent-settings-row className="relative w-full">
        {stacked ? null : <BubbleTail side="left" tone="agent" bordered className="agent-settings-tail" />}
        {renderAgentSettings ? renderAgentSettings(m.agentSettings.agentId) : null}
      </div>
    ) : m.setting ? (
      <div className="relative w-full">
        {stacked ? null : <BubbleTail side={mine ? 'right' : 'left'} tone="agent" bordered />}
        <SettingBubble setting={m.setting} actorName={nameOf(m)} />
      </div>
    ) : m.webTabs ? (
      <div data-web-page-row data-web-page-tabs-row className="relative w-full">
        {stacked ? null : <BubbleTail side="left" tone="card" bordered />}
        <WebPageTabsMessageCard message={m} onOpenExternal={onOpenWebPage} agentBusy={() => Boolean(agentRunning)} />
      </div>
    ) : m.web ? (
      // A page the agent opened, persisted in this channel: scaled canvas by default, one click
      // expands. Alive pages stay pinned at the bottom; a dead one keeps only its last frame.
      <div data-web-page-row className="relative w-full">
        {stacked ? null : <BubbleTail side="left" tone="card" bordered />}
        <WebPageMessageCard message={m} onOpenExternal={onOpenWebPage} agentBusy={() => Boolean(agentRunning)} />
      </div>
    ) : m.interactive ? (
      <div data-interactive-row className="relative w-full">
        {stacked ? null : <BubbleTail side={mine ? 'right' : 'left'} tone="card" bordered />}
        <InteractiveMessageBubble message={m} />
      </div>
    ) : bubbleVisible ? (
      <div
        data-role-bubble
        className={
          (stacked
            ? 'relative max-w-full break-words text-[13px] leading-relaxed '
            : 'moji-bubble-outline relative max-w-full break-words rounded-lg px-3.5 py-2.5 text-[13px] leading-relaxed ' +
              bubbleBg +
              (mine ? ' rounded-tr-sm' : ' rounded-tl-sm')) +
          (quoteFlashId === m.id ? ' moji-msg-flash' : '')
        }
      >
        {stacked ? null : (
          <span
            aria-hidden="true"
            data-bubble-tail={mine ? 'right' : 'left'}
            className={
              'absolute top-2.5 h-2.5 w-2.5 rotate-45 ' +
              (mine ? 'bg-bubble-user -right-1' : 'bg-bubble-agent -left-1')
            }
          />
        )}
        {m.quoteMessageId ? (
          <ChannelQuoteChip
            quoteId={m.quoteMessageId}
            info={(() => {
              const quoted = channelById.get(m.quoteMessageId!)
              return quoted ? quoteInfoOf(quoted) : undefined
            })()}
            onJump={jumpToQuote}
          />
        ) : null}
        <BubbleBody
          text={m.delivery ? stripDeliveryManifest(m.quoteMessageId ? stripChannelQuoteBlock(m.text) : m.text) : m.quoteMessageId ? stripChannelQuoteBlock(m.text) : m.text}
          names={mentionNames}
          labels={mentionLabels}
          tone={mine ? 'user' : 'agent'}
        />
        <MessageMediaGrid images={m.attachments?.images} files={m.attachments?.files} />
        {m.delivery ? <DeliveryBlock delivery={m.delivery} onOpenFile={onOpenFile} goalId={m.goalId} /> : null}
      </div>
    ) : null

    if (stacked) {
      return (
        <div key={m.id} data-message-id={m.id} className="min-w-0">
          {bubble}
          <MessageTags tags={m.tags} className="mt-1.5 px-1" />
          <ChannelAttachments message={m} onOpenFile={onOpenFile} />
          <ChannelExtraBlock extra={m.extra} names={mentionNames} />
          {!mine ? (
            <MessageSuggestions
              items={m.suggest}
              onPick={m.from.id === agentVoice ? onSuggest : undefined}
            />
          ) : null}
        </div>
      )
    }

    return (
      <div
        key={m.id}
        data-message-id={m.id}
        className={'flex items-start gap-2.5 ' + (mine ? 'flex-row-reverse' : '')}
      >
        {avatarOf(m)}
        <div
          className={
            'chat-msg-col min-w-0 w-full max-w-[450px] ' + (mine ? 'flex flex-col items-end' : 'flex flex-col items-start')
          }
        >
          <div className="mb-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 px-1 text-[10.5px]">
            <span className={'font-semibold ' + nameClassOf(m)}>{nameOf(m)}</span>
            {!mine && typeof agentRunning === 'boolean' ? (
              <span
                data-agent-status={agentRunning ? 'running' : 'idle'}
                className={'inline-flex items-center gap-1 ' + (agentRunning ? 'text-seal' : 'text-ink-faint')}
              >
                <span
                  aria-hidden="true"
                  className={
                    'h-1.5 w-1.5 rounded-full ' +
                    (agentRunning ? 'animate-pulse bg-seal' : 'bg-ink-faint/45')
                  }
                />
                {agentRunning ? t('Working') : t('Idle')}
              </span>
            ) : null}
            <span className="text-ink-faint">
              {new Date(m.ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
            </span>
            <span className="text-ink-faint/80" title={t('Recipient')}>
              {'>'} {recipientOf(m)}
            </span>
            {m.auto ? <span className="text-amber-600">{t('Auto')}</span> : null}
          </div>
          {bubble}
          <MessageTags tags={m.tags} className="mt-1.5 px-1" />
          <ChannelAttachments message={m} onOpenFile={onOpenFile} />
          <ChannelExtraBlock extra={m.extra} names={mentionNames} />
          {!mine ? (
            <MessageSuggestions
              items={m.suggest}
              onPick={m.from.id === agentVoice ? onSuggest : undefined}
            />
          ) : null}
          {footer}
        </div>
      </div>
    )
  }

  if (!visible.length) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-ink-faint">
        <ChannelEmptyAvatar voice={agentVoice} avatarId={agentAvatarId} />
        <div className="mt-2 text-[13px]">{t('This is the private chat between you and the current agent')}</div>
        <div className="max-w-[320px] text-[11.5px] leading-relaxed">
          {t('Internal handoffs, tool calls, and reasoning live in the "Thinking" layer; group chat has its own page.')}
        </div>
      </div>
    )
  }

  /*
   * The work dock hangs under the last real reply. Render-only messages (agent settings, an
   * embedded web page the agent opened) look like replies to the row builder but are not part of
   * the conversation, so the dock never moves under them.
   */
  const lastAgentId =
    [...visible]
      .reverse()
      .find((m) => m.kind === 'user' && m.direction === 'out' && !m.ask && !m.agentSettings && !m.web && !m.webTabs)?.id ?? null
  const dock = <WorkDock source={work} actions={workActions} />
  const rows = groupAgentMessages(visible).map((group) => {
    if (group.kind === 'single') {
      return renderMessageRow(group.message, false, group.message.id === lastAgentId ? dock : undefined)
    }
    const first = group.messages[0]
    const firstTime = new Date(first.ts).toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    })
    const lastTime = new Date(group.messages[group.messages.length - 1].ts).toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    })
    return (
      <Fragment key={group.key}>
        <MessageCardStack
          focusId={quoteFlashId}
          leading={avatarOf(first)}
          heading={
            <div className="mb-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 px-1 text-[10.5px]">
              <span className={'font-semibold ' + nameClassOf(first)}>{nameOf(first)}</span>
              {typeof agentRunning === 'boolean' ? (
                <span
                  data-agent-status={agentRunning ? 'running' : 'idle'}
                  className={'inline-flex items-center gap-1 ' + (agentRunning ? 'text-seal' : 'text-ink-faint')}
                >
                  <span
                    aria-hidden="true"
                    className={
                      'h-1.5 w-1.5 rounded-full ' +
                      (agentRunning ? 'animate-pulse bg-seal' : 'bg-ink-faint/45')
                    }
                  />
                  {agentRunning ? t('Working') : t('Idle')}
                </span>
              ) : null}
              <span className="tabular-nums text-ink-faint">
                {firstTime === lastTime ? firstTime : `${firstTime}–${lastTime}`}
              </span>
            </div>
          }
          items={group.messages.map((m) => ({
            id: m.id,
            title: m.title,
            tags: m.tags,
            timeLabel: new Date(m.ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
            node: renderMessageRow(m, true),
          }))}
          footer={group.messages.some((m) => m.id === lastAgentId) ? dock : null}
        />
      </Fragment>
    )
  })

  return (
    <div ref={rootRef} className="flex min-h-full flex-col gap-3 pb-2">
      {visible.length ? (
        <>
          {hasOlder ? (
            <div className="flex items-center justify-center py-2 text-[10.5px] text-ink-faint">
              {t('Scroll up to load earlier messages…')}
            </div>
          ) : null}
          <div ref={sentinelRef} aria-hidden="true" className="h-px w-full" />
          {rows}
          {lastAgentId && visible.some((m) => m.id === lastAgentId) ? null : (
            <div className="ml-[56px] w-full max-w-[450px]">{dock}</div>
          )}
        </>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-ink-faint">
          <ChannelEmptyAvatar voice={agentVoice} avatarId={agentAvatarId} />
          <div className="mt-2 text-[13px]">{t('This is the private chat between you and the current agent')}</div>
          <div className="max-w-[320px] text-[11.5px] leading-relaxed">
            {t('Internal handoffs, tool calls, and reasoning live in the "Thinking" layer; group chat has its own page.')}
          </div>
        </div>
      )}
    </div>
  )
}

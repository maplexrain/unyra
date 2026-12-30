/**
 * One message row in group chat (split out of GroupChatPanel to hold the single-file size gate).
 *
 * When the same agent speaks consecutively, the outer MessageCardStack places this row in the
 * card body; a standalone message still lays directly in the list. This component draws the
 * message only, not grouping or scrolling.
 */
import { memo, useMemo } from 'react'
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react'
import { MessageSquare, UserRound, Workflow } from 'lucide-react'
import type { ChannelMessage } from '../../../agent/types'
import type { AskAnswers } from '../../../agent/tools'
import type { User } from '../../../user/types'
import { t } from '../../../i18n'
import UserAvatar from '../../user/UserAvatar'
import { AgentAvatarGlyph } from '../../learn/agent-team/AgentAvatarGlyph'
import type { AgentTeamMode } from '../../learn/agent-team/conversationList'
import { AGENT_ROSTER_META } from '../../learn/agent-team/agentRoster'
import { groupThreadIdOf } from '../../../learn/groupChat'
import { currentRoleIdOf, peerNameOf } from './agentDisplayName'
import { BubbleBody } from './BubbleBody'
import { AskBubble } from './AskBubble'
import { SettingBubble } from './SettingBubble'
import { useAgentSettingsCardRenderer } from './agentSettingsMessage'
import { WebPageMessageCard } from './webPageMessage'
import { WebPageTabsMessageCard } from './webPageTabsMessage'
import { InteractiveMessageBubble } from './InteractiveMessageBubble'
import { userMentionLabels } from './mentionNames'
import { ChannelAttachments, ChannelExtraBlock } from './ChannelExtras'
import { ChannelQuoteChip, quoteInfoOf, stripChannelQuoteBlock } from './ChannelQuoteChip'
import { DeliveryBlock } from './DeliveryBlock'
import { stripDeliveryManifest } from '../../../agent/delivery'
import { MessageMediaGrid } from './MessageMedia'
import { isVideoFile } from './messageMediaLayout'
import { MessageSuggestions } from './MessageSuggestions'
import { MessageTags } from './MessageTags'
import { workflowDispatchOf } from './workflowDispatch'
import { BubbleTail } from './BubbleTail'
import sponsorQr from '../../../assets/sponsor-qrcode.png'
import sponsorBeg from '../../../assets/sponsor-beg.png'

interface AgentLike {
  id: string
  name: string
  avatarId?: string
  running?: boolean
}

function nameOfPeer(message: ChannelMessage, agents: AgentLike[]): string {
  return peerNameOf(message.from, agents)
}

export interface GroupChatMessageRowHandlers {
  onAskSubmit?: (askId: string, answers: AskAnswers) => void
  onAskCancel?: (askId: string) => void
  onAskExpire?: (askId: string) => void
  onAskHover?: (askId: string, hovering: boolean) => void
  onOpenFile?: (pathOrRel: string, title?: string) => void
  onContextMenu: (e: ReactMouseEvent<HTMLElement>, m: ChannelMessage) => void
  onJumpQuote: (id: string) => void
  onComment: (id: string) => void
  onNodeRef: (id: string, el: HTMLDivElement | null) => void
  /** Click the next-step suggestion under the bubble: fill the composer and auto-send along the group channel (target is the role that sent this message) */
  onSuggest?: (m: ChannelMessage, text: string) => void
  /** Open an embedded web page (agent-browser bubble) in the document-area tab */
  onOpenWebPage?: (url: string, tabId?: string) => void
  /** Any agent in this group is mid-turn (a browser takeover request is held until it ends) */
  agentBusy?: () => boolean
}

export interface GroupChatMessageRowProps {
  m: ChannelMessage
  agents: AgentLike[]
  userName: string
  user: User | null
  flashId: string | null
  mentionNames: string[]
  groupQuotedById: Map<string, ChannelMessage>
  isThreadRoot: boolean
  commentCount: number
  canComment: boolean
  /**
   * Callbacks are **packed into one stable-identity box** (see rowHandlers in GroupChatPanel):
   * the row component can memo only if every prop reference is stable, while callbacks are fresh
   * closures every frame. The box identity stays fixed, its internal fields refresh each render,
   * and the row just calls through its props as usual.
   */
  handlers: GroupChatMessageRowHandlers
  /** Inside the card stack, draw the message only: no avatar, no name row, and no second bubble wrapper */
  stacked?: boolean
  /** Widgets under the bubble (e.g. work panel): rendered at the end of the content column, same left edge and width as the bubble */
  footer?: ReactNode
}

function GroupChatMessageRowView({
  m,
  agents,
  userName,
  user,
  flashId,
  mentionNames,
  groupQuotedById,
  isThreadRoot,
  commentCount,
  canComment,
  handlers,
  stacked = false,
  footer,
}: GroupChatMessageRowProps): ReactNode {
  const {
    onAskSubmit,
    onAskCancel,
    onAskExpire,
    onAskHover,
    onOpenFile,
    onContextMenu,
    onJumpQuote,
    onComment,
    onNodeRef,
    onSuggest,
  } = handlers
  const fromRole = m.from.kind === 'role'
  /*
   * `@user` is a placeholder, not a name: the mention token is rewritten to the reader's nickname
   * before rendering (see mentionNames). Memoized because the body memo depends on its identity.
   */
  const mentionLabels = useMemo(() => userMentionLabels(userName), [userName])
  const renderAgentSettings = useAgentSettingsCardRenderer()
  const roleId = fromRole ? (currentRoleIdOf(m.from.id) as AgentTeamMode) : undefined
  const meta = roleId ? AGENT_ROSTER_META[roleId] : undefined
  const senderAgent = roleId ? agents.find((a) => a.id === roleId) : undefined
  const mine = m.from.kind === 'user'
  /**
   * Workflow starts arrive as ordinary user messages (the host posts a natural-language sentence
   * quoting the relay entry). Style them as a system dispatch on the render layer only — the
   * message, its routing and its stored text stay untouched.
   */
  const dispatch = mine ? workflowDispatchOf(m.text) : null
  const systemDispatch = dispatch !== null
  const dispatchLabel = dispatch?.label || t('Workflows')
  const commentEntry = canComment && commentCount > 0 ? (
    <button
      type="button"
      onClick={() => onComment(m.id)}
      title={m.goalId ? groupThreadIdOf(m.goalId, m.id) : undefined}
      className="flex w-full items-center gap-1 rounded-md px-1.5 py-0.5 text-left text-[10.5px] text-ink-faint transition-colors hover:bg-line/25 hover:text-ink-soft"
    >
      <MessageSquare size={11} />
      {t('Comments {0}', commentCount)}
    </button>
  ) : null
  const hasMedia = Boolean(
    m.attachments?.images?.length || (m.attachments?.files ?? []).some((f) => isVideoFile(f)),
  )
  const bubbleVisible = Boolean(
    m.text.trim() || hasMedia || m.delivery || commentEntry || m.quoteMessageId || m.tipRequest,
  )
  const ccNames = Array.from(
    new Set([
      ...(m.cc?.map((p) => agents.find((a) => a.id === p.id)?.name || p.name) ?? []),
      ...(m.mention ? [agents.find((a) => a.id === m.mention?.id)?.name || m.mention.name] : []),
    ]),
  ).filter(Boolean)

  const bubble = m.ask ? (
    <div className="relative w-full">
      {stacked ? null : <BubbleTail side="left" tone="agent" bordered />}
      <AskBubble
        ask={m.ask}
        actorName={nameOfPeer(m, agents)}
        onSubmit={onAskSubmit ? (answers) => onAskSubmit(m.ask!.id, answers) : undefined}
        onCancel={onAskCancel ? () => onAskCancel(m.ask!.id) : undefined}
        onExpire={onAskExpire ? () => onAskExpire(m.ask!.id) : undefined}
        onHover={onAskHover ? (hovering) => onAskHover(m.ask!.id, hovering) : undefined}
      />
    </div>
  ) : m.agentSettings ? (
    <div data-agent-settings-row className="relative w-full">
      {stacked ? null : (
        <BubbleTail side="left" tone="agent" bordered className="agent-settings-tail" />
      )}
      {renderAgentSettings ? renderAgentSettings(m.agentSettings.agentId) : null}
    </div>
  ) : m.setting ? (
    <div className="relative w-full">
      {stacked ? null : <BubbleTail side="left" tone="agent" bordered />}
      <SettingBubble setting={m.setting} actorName={nameOfPeer(m, agents)} />
    </div>
  ) : m.webTabs ? (
    // Several live pages of one agent, folded into a single browser card with embedded tabs.
    <div data-web-page-row data-web-page-tabs-row className="relative w-full">
      {stacked ? null : <BubbleTail side="left" tone="card" bordered />}
      <WebPageTabsMessageCard message={m} onOpenExternal={handlers.onOpenWebPage} agentBusy={handlers.agentBusy} />
    </div>
  ) : m.web ? (
    // A page the agent opened in this group, persisted here: scaled canvas, expandable on click,
// alive pages pinned to the bottom of the group feed.
    <div data-web-page-row className="relative w-full">
      {stacked ? null : <BubbleTail side="left" tone="card" bordered />}
      <WebPageMessageCard message={m} onOpenExternal={handlers.onOpenWebPage} agentBusy={handlers.agentBusy} />
    </div>
  ) : m.interactive ? (
    // Free-form card: HTML + JS in a sandboxed iframe. Always a standalone card (never card-stack),
    // because the stack would collapse the form into its title line.
    <div data-interactive-row className="relative w-full">
      {stacked ? null : <BubbleTail side="left" tone="card" bordered />}
      <InteractiveMessageBubble message={m} />
    </div>
  ) : bubbleVisible ? (
    <div
      data-role-bubble
      onContextMenu={(e) => onContextMenu(e, m)}
      className={
        (stacked
          ? 'relative max-w-full break-words text-[13px] leading-relaxed '
          : systemDispatch
            ? 'moji-bubble-outline relative w-fit max-w-full break-words rounded-lg px-3.5 py-2.5 text-[13px] leading-relaxed ' +
              (mine ? 'bg-bubble-user text-ink-strong rounded-tr-sm' : 'bg-bubble-agent text-ink rounded-tl-sm')
            : 'moji-bubble-outline relative max-w-full break-words rounded-lg px-3.5 py-2.5 text-[13px] leading-relaxed ' +
              (mine
                ? 'bg-bubble-user text-ink-strong rounded-tr-sm'
                : 'bg-bubble-agent text-ink rounded-tl-sm')) +
        (flashId === m.id ? ' moji-msg-flash' : '')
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
      {systemDispatch ? (
        <div
          data-workflow-dispatch-body
          className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] leading-relaxed text-ink-soft"
        >
          <Workflow size={11} aria-hidden="true" className="shrink-0 text-seal-deep" />
          <span className="text-[13px] font-medium text-ink-strong">{t('Workflow started')}</span>
          <span className="max-w-[14rem] truncate rounded-full bg-seal/10 px-2 py-0.5 text-[11px] font-medium text-seal">
            {dispatchLabel}
          </span>
          <span aria-hidden="true" className="text-ink-faint">·</span>
          <span>{t('Task dispatched; preparing to run.')}</span>
        </div>
      ) : (
        <>
          {m.quoteMessageId ? (
            <ChannelQuoteChip
              quoteId={m.quoteMessageId}
              info={(() => {
                const quoted = groupQuotedById.get(m.quoteMessageId!)
                return quoted ? quoteInfoOf(quoted) : undefined
              })()}
              onJump={onJumpQuote}
            />
          ) : null}
          <BubbleBody
            text={m.delivery ? stripDeliveryManifest(m.quoteMessageId ? stripChannelQuoteBlock(m.text) : m.text) : m.quoteMessageId ? stripChannelQuoteBlock(m.text) : m.text}
            names={mentionNames}
            labels={mentionLabels}
            tone={mine ? 'user' : 'agent'}
          />
          <MessageMediaGrid images={m.attachments?.images} files={m.attachments?.files} />
          {m.tipRequest ? (
            <div data-tip-request-media className="mt-2.5 flex items-start gap-2.5">
              <img
                data-tip-request-meme
                src={sponsorBeg}
                alt={t('Sponsor request meme')}
                draggable={false}
                className="h-40 w-40 shrink-0 rounded-xl border border-line/70 bg-paper object-cover"
              />
              <div
                data-tip-request-qr
                className="flex h-40 w-40 shrink-0 flex-col items-center rounded-xl border border-line/70 bg-paper px-1.5 pt-1.5 pb-1.5"
              >
                <img
                  src={sponsorQr}
                  alt={t('Sponsor QR code')}
                  draggable={false}
                  className="min-h-0 w-full flex-1 object-contain"
                />
                <div className="pt-1 text-center text-[10.5px] leading-none text-ink-faint">{t('Scan to sponsor')}</div>
              </div>
            </div>
          ) : null}
          {m.delivery ? <DeliveryBlock delivery={m.delivery} onOpenFile={onOpenFile} goalId={m.goalId} /> : null}
        </>
      )}
      {commentEntry ? <div className="mt-2 border-t border-line/40 pt-1.5">{commentEntry}</div> : null}
    </div>
  ) : null

  const registerNode = (el: HTMLDivElement | null) => {
    onNodeRef(m.id, el)
    // A tabbed browser card stands in for every page message inside it: deep links and handoff
    // focus still address the individual message ids, so point them at the one card.
    m.webTabs?.forEach((tab) => onNodeRef(tab.messageId, el))
  }

  if (stacked) {
    return (
      <div data-message-id={m.id} ref={registerNode} className="min-w-0">
        {bubble}
        <ChannelAttachments message={m} onOpenFile={onOpenFile} />
        <ChannelExtraBlock extra={m.extra} names={mentionNames} />
        {m.ask && commentEntry ? <div className="mt-1.5 w-fit">{commentEntry}</div> : null}
        {!mine ? <MessageSuggestions items={m.suggest} onPick={(text) => onSuggest?.(m, text)} /> : null}
      </div>
    )
  }

  return (
    <div
      data-message-id={m.id}
      data-workflow-dispatch={systemDispatch ? 'true' : undefined}
      data-tip-request={m.tipRequest ? 'true' : undefined}
      ref={registerNode}
      className={'flex items-start gap-2.5 ' + (mine ? 'flex-row-reverse' : '')}
    >
      {mine ? (
        user ? (
          <UserAvatar profile={user.profile} size={46} seed={user.id} className="mt-1.5 ring-1 ring-line/70" />
        ) : (
          <span className="mt-1.5 flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-line/70 text-ink-faint">
            <UserRound size={20} />
          </span>
        )
      ) : (
        <span
          className={
            'mt-1.5 flex h-[46px] w-[46px] shrink-0 items-center justify-center overflow-hidden rounded-full border ' +
            (meta?.avatarClass ?? 'border-line/70 bg-line/45 text-ink-soft')
          }
        >
          <AgentAvatarGlyph
            avatarId={senderAgent?.avatarId}
            fallback={meta?.fallbackIcon ?? MessageSquare}
            size={21}
            imgSize={46}
            imgClassName="h-[46px] w-[46px] rounded-full"
          />
        </span>
      )}
      <div
        className={
          'chat-msg-col min-w-0 w-full max-w-[450px] ' + (mine ? 'flex flex-col items-end' : 'flex flex-col items-start')
        }
      >
        <div
          data-message-meta="true"
          onContextMenu={(e) => onContextMenu(e, m)}
          className="mb-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 px-1 text-[10.5px]"
        >
          <span className={'font-semibold ' + (mine ? 'text-ink-strong' : (meta?.nameClass ?? 'text-ink-strong'))}>
            {mine ? userName : nameOfPeer(m, agents)}
          </span>
          {!mine && senderAgent ? (
            <span
              data-agent-status={senderAgent.running ? 'running' : 'idle'}
              className={'inline-flex items-center gap-1 ' + (senderAgent.running ? 'text-seal' : 'text-ink-faint')}
            >
              <span
                aria-hidden="true"
                className={
                  'h-1.5 w-1.5 rounded-full ' + (senderAgent.running ? 'animate-pulse bg-seal' : 'bg-ink-faint/45')
                }
              />
              {senderAgent.running ? t('Working') : t('Idle')}
            </span>
          ) : null}
          <span className="text-ink-faint">
            {new Date(m.ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
          </span>
          <span className="text-ink-faint/80">
            {ccNames.length ? ccNames.map((name) => '@' + name).join('、') : t('Group')}
          </span>
          {isThreadRoot ? (
            <span className="rounded-full bg-seal/12 px-1.5 py-0.5 text-[9.5px] font-medium text-seal">
              {t('Original')}
            </span>
          ) : null}
        </div>
        {bubble}
        <MessageTags tags={m.tags} className="mt-1.5 px-1" />
        <ChannelAttachments message={m} onOpenFile={onOpenFile} />
        <ChannelExtraBlock extra={m.extra} names={mentionNames} />
        {m.ask && commentEntry ? <div className="mt-1.5 w-fit">{commentEntry}</div> : null}
        {!mine ? <MessageSuggestions items={m.suggest} onPick={(text) => onSuggest?.(m, text)} /> : null}
        {footer}
      </div>
    </div>
  )
}

/**
 * Render boundary of one message row (2026-12-04 performance optimization, see trace analysis).
 *
 * The deck renders the whole batch in the DOM (`deckOrder` is every entry), and
 * `GroupChatPanel` rebuilds every row's elements on a single re-render — one unrelated click
 * used to reconcile all 34 messages, about 9000 DOM nodes (measured MessageCardStack single
 * pass 36.9ms).
 *
 * Default shallow compare is enough here: data props (`m` / `agents` / quote table…) keep
 * reference on unrelated writes; callbacks all live in the identity-stable `handlers` box (see
 * the props comment), so only the rows that actually changed redraw.
 */
export const GroupChatMessageRow = memo(GroupChatMessageRowView)

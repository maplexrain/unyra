/**
 * 群聊里的一条消息行（从 GroupChatPanel 拆出来，保住单文件体积门禁）。
 *
 * 同一个 agent 连续发言时，外层 MessageCardStack 会把这一行塞进卡牌正文；
 * 单条消息仍直接铺在列表里。这里只画消息本身，不负责分组或滚动。
 */
import { memo } from 'react'
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react'
import { MessageSquare, UserRound } from 'lucide-react'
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
import { ChannelAttachments, ChannelExtraBlock } from './ChannelExtras'
import { ChannelQuoteChip, quoteInfoOf, stripChannelQuoteBlock } from './ChannelQuoteChip'
import { DeliveryBlock } from './DeliveryBlock'
import { stripDeliveryManifest } from '../../../agent/delivery'
import { MessageMediaGrid } from './MessageMedia'
import { isVideoFile } from './messageMediaLayout'
import { MessageSuggestions } from './MessageSuggestions'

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
  /** 点气泡下的下一步建议：填输入框并沿群聊通道自动发送（目标是发这条消息的 role） */
  onSuggest?: (m: ChannelMessage, text: string) => void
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
   * 回调**打成一个身份稳定的盒子**（见 GroupChatPanel 的 rowHandlers）：
   * 行组件 memo 得住的前提是所有 props 引用不变，而回调每帧都是新闭包。
   * 盒子身份不变、内部字段每次渲染刷新，行里照常按属性调用即可。
   */
  handlers: GroupChatMessageRowHandlers
  /** 卡牌堆叠里只画消息本身：不画头像、姓名行，也不再套第二层气泡 */
  stacked?: boolean
  /** 气泡下方挂件（如 work 面板）：渲染在内容列末尾，与气泡同左缘同宽 */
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
  const roleId = fromRole ? (currentRoleIdOf(m.from.id) as AgentTeamMode) : undefined
  const meta = roleId ? AGENT_ROSTER_META[roleId] : undefined
  const senderAgent = roleId ? agents.find((a) => a.id === roleId) : undefined
  const mine = m.from.kind === 'user'
  const commentEntry = canComment && commentCount > 0 ? (
    <button
      type="button"
      onClick={() => onComment(m.id)}
      title={m.goalId ? groupThreadIdOf(m.goalId, m.id) : undefined}
      className="flex w-full items-center gap-1 rounded-md px-1.5 py-0.5 text-left text-[10.5px] text-ink-faint transition-colors hover:bg-line/25 hover:text-ink-soft"
    >
      <MessageSquare size={11} />
      {t('评论 {0}', commentCount)}
    </button>
  ) : null
  const hasMedia = Boolean(
    m.attachments?.images?.length || (m.attachments?.files ?? []).some((f) => isVideoFile(f)),
  )
  const bubbleVisible = Boolean(
    m.text.trim() || hasMedia || m.delivery || commentEntry || m.quoteMessageId,
  )
  const ccNames = Array.from(
    new Set([
      ...(m.cc?.map((p) => agents.find((a) => a.id === p.id)?.name || p.name) ?? []),
      ...(m.mention ? [agents.find((a) => a.id === m.mention?.id)?.name || m.mention.name] : []),
    ]),
  ).filter(Boolean)

  const bubble = m.ask ? (
    <AskBubble
      ask={m.ask}
      actorName={nameOfPeer(m, agents)}
      onSubmit={onAskSubmit ? (answers) => onAskSubmit(m.ask!.id, answers) : undefined}
      onCancel={onAskCancel ? () => onAskCancel(m.ask!.id) : undefined}
      onExpire={onAskExpire ? () => onAskExpire(m.ask!.id) : undefined}
      onHover={onAskHover ? (hovering) => onAskHover(m.ask!.id, hovering) : undefined}
    />
  ) : bubbleVisible ? (
    <div
      onContextMenu={(e) => onContextMenu(e, m)}
      className={
        (stacked
          ? 'relative max-w-full break-words text-[13px] leading-relaxed '
          : 'relative max-w-full break-words rounded-lg px-3.5 py-2.5 text-[13px] leading-relaxed ' +
            (mine
              ? 'bg-bubble-user text-ink-strong rounded-tr-sm'
              : 'bg-bubble-agent text-ink rounded-tl-sm ring-1 ring-line/50')) +
        (flashId === m.id ? ' moji-msg-flash' : '')
      }
    >
      {stacked ? null : (
        <span
          aria-hidden="true"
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
            const quoted = groupQuotedById.get(m.quoteMessageId!)
            return quoted ? quoteInfoOf(quoted) : undefined
          })()}
          onJump={onJumpQuote}
        />
      ) : null}
      <BubbleBody
        text={m.delivery ? stripDeliveryManifest(m.quoteMessageId ? stripChannelQuoteBlock(m.text) : m.text) : m.quoteMessageId ? stripChannelQuoteBlock(m.text) : m.text}
        names={mentionNames}
        labels={{ 用户: userName }}
        tone={mine ? 'user' : 'agent'}
      />
      <MessageMediaGrid images={m.attachments?.images} files={m.attachments?.files} />
      {m.delivery ? <DeliveryBlock delivery={m.delivery} onOpenFile={onOpenFile} goalId={m.goalId} /> : null}
      {commentEntry ? <div className="mt-2 border-t border-line/40 pt-1.5">{commentEntry}</div> : null}
    </div>
  ) : null

  if (stacked) {
    return (
      <div data-message-id={m.id} ref={(el) => onNodeRef(m.id, el)} className="min-w-0">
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
      ref={(el) => onNodeRef(m.id, el)}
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
          'min-w-0 w-full max-w-[450px] ' + (mine ? 'flex flex-col items-end' : 'flex flex-col items-start')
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
              {senderAgent.running ? t('工作中') : t('空闲')}
            </span>
          ) : null}
          <span className="text-ink-faint">
            {new Date(m.ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
          </span>
          <span className="text-ink-faint/80">
            {ccNames.length ? ccNames.map((name) => '@' + name).join('、') : t('群聊')}
          </span>
          {isThreadRoot ? (
            <span className="rounded-full bg-seal/12 px-1.5 py-0.5 text-[9.5px] font-medium text-seal">
              {t('原消息')}
            </span>
          ) : null}
        </div>
        {bubble}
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
 * 一条消息行的**渲染边界**（2026-12-04 性能优化，见 trace 分析）。
 *
 * 牌堆把整批消息都渲染在 DOM 里（`deckOrder` 是全部条目），而 `GroupChatPanel`
 * 只要重渲染一次就重建全部行的元素——之前一次无关点击会让 34 条消息、约 9000 个
 * DOM 节点全部 reconcile 一遍（实测 MessageCardStack 单趟 36.9ms）。
 *
 * 这里用默认浅比较就够：数据 props（`m` / `agents` / 引用表…）在无关写入时引用不变，
 * 回调全部打在身份稳定的 `handlers` 盒子里（见 props 注释），于是只有真正变了的那几条
 * 会重画。
 */
export const GroupChatMessageRow = memo(GroupChatMessageRowView)

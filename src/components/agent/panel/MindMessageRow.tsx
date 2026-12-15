/**
 * One row in the mind layer: first answer 'who said what through which channel', then decide
 * whether to expand the process.
 *
 * Post-refactor conventions:
 * - The header always exposes channel, sender, recipient, time and this hop's context
 *   usage; raw envelope metadata is kept only in the a11y layer (readable when debugging,
 *   but no visual noise);
 * - The body (reply text / deliverable / hint / attachment) always expands directly;
 * - Thinking / tool / body parts inside one message each split into independent rows, level
 *   with the message's other parts; only the first row of each message carries the sender
 *   header, so every tool row does not repeat 'research agent 00:13'.
 *
 * Shared by history messages and the work view: a work's messages are the task the role
 * assigned to it plus its execution process.
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  Bot,
  MessagesSquare,
  UserRound,
  Users,
  Wrench,
} from 'lucide-react'
import { channelMetaLineOf, currentUserName } from '../../../learn/roleWork/channels'
import { contextRatio, formatTokens } from '../../../lib/usage'
import { InjectBlock, MessageRow, type MessageRowProps } from './MessageBubble'
import { flattenParts, type InjectItem, type PartItem } from './partGroups'
import { t, useLocale } from '../../../i18n'
import type { AgentPart, ConversationMessage, MessageUsage } from '../../../agent/types'

function timeOf(ts: number): string {
  return new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

type ChannelKey = 'user' | 'agent' | 'group' | 'work' | 'reply'

const CHANNEL_STYLE: Record<
  ChannelKey,
  { label: string; className: string; icon: typeof UserRound }
> = {
  user: { label: '用户', className: 'bg-sky-500/10 text-sky-700', icon: UserRound },
  agent: { label: 'Agent', className: 'bg-violet-500/10 text-violet-700', icon: Bot },
  group: { label: '群聊', className: 'bg-teal-500/10 text-teal-700', icon: Users },
  work: { label: 'Work', className: 'bg-amber-500/10 text-amber-700', icon: Wrench },
  reply: { label: '回复', className: 'bg-seal/10 text-seal-deep', icon: MessagesSquare },
}

/** Which work this message belongs to in the mind list; display marker only, not part of the context */
export interface MindWorkMessageMeta {
  id: string
  name: string
}

const COLLAPSED_MAX_HEIGHT = 400

function fromNameOf(m: ConversationMessage, agentName: string, work?: MindWorkMessageMeta): string {
  return work
    ? work.name
    : m.channel?.from.name?.trim() ||
      (m.role === 'user' ? currentUserName() : agentName || t('智能体'))
}

function toNameOf(m: ConversationMessage, agentName: string, work?: MindWorkMessageMeta): string {
  return work ? agentName : m.channel?.to.name?.trim() || ''
}

function channelKeyOf(m: ConversationMessage, work?: MindWorkMessageMeta): ChannelKey {
  return work ? 'work' : m.channel?.channel ?? (m.role === 'user' ? 'user' : 'reply')
}

function isExternal(m: ConversationMessage, work?: MindWorkMessageMeta): boolean {
  return Boolean(work) || Boolean(m.channel && m.channel.from.kind !== 'user')
}

/**
 * Send/receive direction in the work channel. The task the role assigns to the work and the
 * deliverable the work sends back to the role must be separable at a glance: the former is
 * 'received', the latter 'sent'.
 */
type WorkTransfer = 'work-in' | 'work-out'

function workTransferOf(m: ConversationMessage): WorkTransfer | null {
  const from = m.channel?.from.kind
  const to = m.channel?.to.kind
  if (from === 'role' && to === 'work') return 'work-in'
  if (from === 'work' && to === 'role') return 'work-out'
  return null
}

/** Smallest display unit split out of a message; `null` for messages with only attachments / deliverables and no part */
type MindUnit = PartItem | null

function unitsOf(m: ConversationMessage, prelude: InjectItem[] | undefined): MindUnit[] {
  const items = flattenParts(m.parts, prelude)
  return items.length ? items : [null]
}

function MindUnitHeader({
  m,
  agentName,
  work,
  channelKey,
  meta,
  usage,
  ratio,
  hideTime,
}: {
  m: ConversationMessage
  agentName: string
  work?: MindWorkMessageMeta
  channelKey: ChannelKey
  meta: string
  usage?: MessageUsage
  ratio: number | null
  hideTime?: boolean
}) {
  const style = CHANNEL_STYLE[channelKey]
  const Icon = style.icon
  const fromName = fromNameOf(m, agentName, work)
  const toName = toNameOf(m, agentName, work)
  return (
    <>
      {meta && (
        <span data-mind-raw className="sr-only">
          {meta}
        </span>
      )}
      <div className="mb-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
        <span
          data-mind-channel={channelKey}
          data-work-chip={channelKey === 'work' ? work?.name || fromName : undefined}
          className={
            'inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium ' +
            style.className
          }
        >
          <Icon size={10} className="shrink-0" />
          {t(style.label)}
        </span>
        <span className="min-w-0 max-w-[42%] truncate font-medium text-ink-strong" title={fromName}>
          {fromName}
        </span>
        {toName && (
          <span className="inline-flex min-w-0 items-center gap-1 text-[10.5px] text-ink-faint">
            <ArrowRight size={10} className="shrink-0" />
            <span className="max-w-[160px] truncate" title={toName}>
              {toName}
            </span>
          </span>
        )}
        {!hideTime && <span className="text-[10px] tabular-nums text-ink-faint">{timeOf(m.ts)}</span>}
        {usage && (
          <span
            className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full bg-line/40 px-1.5 py-0.5 text-[10px] tabular-nums text-ink-soft"
            title={t('这一跳的上下文占用 {0} / {1} token；输出 {2} token', formatTokens(usage.contextTokens), usage.contextWindow ? formatTokens(usage.contextWindow) : '—', formatTokens(usage.outputTokens))}
          >
            ↑{formatTokens(usage.contextTokens)}
            {ratio !== null && <span className="text-ink-faint">· {Math.round(ratio * 100)}%</span>}
            <span className="text-ink-faint">↓{formatTokens(usage.outputTokens)}</span>
          </span>
        )}
      </div>
    </>
  )
}

function partOf(item: MindUnit): AgentPart | null {
  return item && item.type !== 'inject' ? item : null
}

function unitMessage(m: ConversationMessage, part: AgentPart | null, first: boolean, last: boolean): ConversationMessage {
  return {
    ...m,
    parts: part ? [part] : [],
    // Attachments and references appear only on the first row; the delivery marker hangs on the last row, so the parts of one message are not repeated.
    images: first ? m.images : undefined,
    files: first ? m.files : undefined,
    quote: first ? m.quote : undefined,
    delivery: last ? m.delivery : undefined,
    // usage goes only into the header of this message's first row; it is not handed to the body renderer.
    usage: undefined,
  }
}

function MindUnitRow({
  m,
  item,
  index,
  count,
  agentName,
  work,
  external,
  body,
  msgRefs,
  flash,
  streaming,
  hideTime,
}: {
  m: ConversationMessage
  item: MindUnit
  index: number
  count: number
  agentName: string
  work?: MindWorkMessageMeta
  external: boolean
  body: Omit<MessageRowProps, 'm' | 'msgRefs' | 'flash' | 'streaming'>
  msgRefs?: MessageRowProps['msgRefs']
  flash: boolean
  streaming: boolean
  hideTime?: boolean
}) {
  const first = index === 0
  const last = index === count - 1
  const part = partOf(item)
  const channelKey = channelKeyOf(m, work)
  const transfer = workTransferOf(m)
  const isUser = m.role === 'user' || m.channel?.from.kind === 'user'
  const isBody = part?.type === 'text' || part?.type === 'notice' || item?.type === 'inject'
  const isWorkRow = channelKey === 'work'
  /** Every row split out of one work message carries the work marker: the first row uses the channel badge in the header, the rest use the small badge here */
  const workLabel = work?.name || m.channel?.from.name?.trim() || m.channel?.to.name?.trim() || ''
  /**
   * Left edge bar:
   * - one color each for work in / work out, so the two directions do not blur together in one timeline;
   * - user messages and body get a lighter edge, so 'who is speaking' reads before the content;
   * - tool rows add no border: they already have their own collapse shell.
   */
  const edgeClass = transfer
    ? transfer === 'work-in'
      ? 'border-l-[3px] border-l-amber-500/70 '
      : 'border-l-[3px] border-l-violet-500/70 '
    : isUser
      ? 'border-l-2 border-l-sky-500/40 '
      : isBody
        ? 'border-l-2 border-l-seal/35 '
        : ''
  const meta = first && m.channel ? channelMetaLineOf(m.channel) : ''
  const usage = first ? m.usage : undefined
  const ratio = usage ? contextRatio(usage) : null
  /**
   * Only external message bodies need the 400px collapse; thinking / tool rows already have their
   * own collapse shell, and wrapping another layer would give one tool two 'expand' buttons.
   */
  const collapseText = external && (part?.type === 'text' || part?.type === 'notice' || item?.type === 'inject')
  const [expanded, setExpanded] = useState(false)
  const [overflowing, setOverflowing] = useState(false)
  const measureRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const el = measureRef.current
    if (!el || !collapseText) {
      setOverflowing(false)
      return
    }
    const measure = () => setOverflowing(el.scrollHeight > COLLAPSED_MAX_HEIGHT + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [collapseText, m.id, index])

  const unitM = useMemo(() => unitMessage(m, part, first, last), [m, part, first, last])
  return (
    <div
      ref={(el) => {
        if (!first || !msgRefs?.current) return
        if (el) msgRefs.current.set(m.id, el)
        else msgRefs.current.delete(m.id)
      }}
      data-mind-unit-id={`${m.id}:${index}`}
      data-mind-message-id={first ? m.id : undefined}
      data-mind-ts={m.ts}
      data-mind-unit-ts={m.ts}
      data-mind-part-type={item?.type ?? 'empty'}
      data-work-message={work ? work.id : undefined}
      data-work-marker={isWorkRow ? workLabel || 'work' : undefined}
      data-work-transfer={transfer ?? undefined}
      data-mind-collapsible={collapseText ? 'true' : undefined}
      data-mind-expanded={collapseText ? (expanded ? 'true' : 'false') : undefined}
      style={channelKey === 'work' ? { filter: 'brightness(0.8)' } : undefined}
      className={
        'my-0.5 px-2.5 py-1.5 ' +
        edgeClass +
        (channelKey === 'work' ? '' : 'bg-card/55 ') +
        (body.faded ? 'opacity-55 ' : '')
      }
    >
      {first ? (
        <MindUnitHeader
          m={m}
          agentName={agentName}
          work={work}
          channelKey={channelKey}
          meta={meta}
          usage={usage}
          ratio={ratio}
          hideTime={hideTime}
        />
      ) : isWorkRow || !hideTime ? (
        <div
          data-work-row-label={isWorkRow ? 'true' : undefined}
          className="mb-0.5 flex min-w-0 items-center gap-1.5 text-[10px] text-ink-faint"
        >
          {isWorkRow && (
            <span
              data-work-chip
              className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-amber-500/10 px-1.5 py-0.5 text-[9.5px] font-medium text-amber-700"
            >
              <Wrench size={9} className="shrink-0" />
              Work
            </span>
          )}
          {isWorkRow && workLabel && (
            <span className="min-w-0 max-w-[45%] truncate text-ink-soft" title={workLabel}>
              {workLabel}
            </span>
          )}
          {!hideTime && <span className="shrink-0 tabular-nums">{timeOf(m.ts)}</span>}
        </div>
      ) : null}
      <div
        ref={measureRef}
        className={collapseText && !expanded ? 'max-h-[400px] overflow-hidden' : ''}
      >
        {item?.type === 'inject' ? (
          <InjectBlock item={item} />
        ) : (
          <MessageRow
            {...body}
            m={unitM}
            faded={false}
            flash={flash}
            mind
            streaming={streaming && part?.type === 'text'}
            fill={body.fill || external}
          />
        )}
      </div>
      {collapseText && overflowing && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="mt-1.5 cursor-pointer text-[10.5px] text-ink-faint transition hover:text-seal"
        >
          {expanded ? t('收起') : t('展开全文')}
        </button>
      )}
    </div>
  )
}

export const MindMessageRow = memo(function MindMessageRow({
  m,
  agentName,
  faded,
  flash,
  fill = false,
  streaming = false,
  hideTime = false,
  work,
  ...rest
}: MessageRowProps & {
  /** Display name of the current role; for user messages this is the user module's nickname */
  agentName: string
  /** Work message: marks the owning work and distinguishes it from role messages with a separate background */
  work?: MindWorkMessageMeta
  /** Streaming temp messages have no real persisted time, so the header omits the timestamp */
  hideTime?: boolean
}) {
  useLocale()
  const { msgRefs, prelude, ...body } = rest
  const units = useMemo(() => unitsOf(m, prelude), [m, prelude])
  const external = isExternal(m, work)
  return (
    <>
      {units.map((item, index) => (
        <MindUnitRow
          key={`${m.id}:unit:${index}`}
          m={m}
          item={item}
          index={index}
          count={units.length}
          agentName={agentName}
          work={work}
          external={external}
          body={{ ...body, faded, fill }}
          msgRefs={msgRefs}
          flash={flash}
          streaming={streaming}
          hideTime={hideTime}
        />
      ))}
    </>
  )
})

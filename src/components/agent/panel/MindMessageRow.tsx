/**
 * One entry of the mind timeline, rewritten around a single idea: **a rail, not a stack of chips**.
 *
 * The old row put five different chrome elements on every line — a filled channel pill, a sender
 * name, an arrow, a recipient, a timestamp, a token bubble, a coloured 3px edge — and then repeated
 * a smaller copy of that for every part of the same message. Scanning a long list meant reading the
 * same labels dozens of times while the content was squeezed into the middle.
 *
 * The layout now is:
 * - one **rail** on the left (a dot per entry, a hairline joining the parts) that encodes the
 *   channel by colour instead of a pill that has to be read;
 * - one **identity line** per message (who → whom, time, this hop's context), never repeated for the
 *   following parts;
 * - the body and its process parts (thinking / tools / injections) hang under that line in an
 *   indent, each part keeping its own disclosure but no per-row labels;
 * - work messages get no chrome here at all: they are grouped into a work episode (see
 *   MindWorkEpisode), which prints the work name once.
 *
 * Data attributes are part of the contract with the locate rail, the flash effect and the tests:
 * `data-mind-message-id` / `data-mind-ts` / `data-mind-channel` / `data-mind-unit-id` stay on the
 * same nodes as before.
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { channelMetaLineOf } from '../../../learn/roleWork/channels'
import { contextRatio, formatTokens } from '../../../lib/usage'
import { InjectBlock, MessageRow, type MessageRowProps } from './MessageBubble'
import {
  channelKeyOf,
  fromNameOf,
  isExternal,
  MIND_CHANNEL_STYLE,
  partOf,
  toNameOf,
  unitMessage,
  unitsOf,
  workTransferOf,
  type MindChannelKey,
  type MindUnitItem,
  type MindWorkMessageMeta,
  type WorkTransfer,
} from './mindUnits'
import { t, useLocale } from '../../../i18n'
import type { ConversationMessage, MessageUsage } from '../../../agent/types'

const COLLAPSED_MAX_HEIGHT = 400

function timeOf(ts: number): string {
  return new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

function UsageChip({ usage }: { usage: MessageUsage }) {
  const ratio = contextRatio(usage)
  return (
    <span
      className="ml-auto inline-flex shrink-0 items-center gap-1 text-[9.5px] tabular-nums text-ink-faint"
      title={t(
        'This hop uses {0} / {1} context tokens; output {2} tokens',
        formatTokens(usage.contextTokens),
        usage.contextWindow ? formatTokens(usage.contextWindow) : '—',
        formatTokens(usage.outputTokens),
      )}
    >
      <span>↑{formatTokens(usage.contextTokens)}</span>
      {ratio !== null && <span className="text-ink-faint/70">{Math.round(ratio * 100)}%</span>}
      <span>↓{formatTokens(usage.outputTokens)}</span>
    </span>
  )
}

/**
 * The identity line: channel word, sender, recipient, time, context usage. Shown once per message,
 * on its first row; parts that follow hang under it.
 */
function MindIdentityLine({
  fromName,
  toName,
  channelKey,
  meta,
  usage,
  hideTime,
  ts,
}: {
  /** Sender: the work's own name for a work step, otherwise the envelope's sender */
  fromName: string
  toName: string
  channelKey: MindChannelKey
  meta: string
  usage?: MessageUsage
  hideTime?: boolean
  ts: number
}) {
  const style = MIND_CHANNEL_STYLE[channelKey]
  return (
    <>
      {meta && (
        <span data-mind-raw className="sr-only">
          {meta}
        </span>
      )}
      <div className="mb-1 flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
        <span data-mind-channel={channelKey} className={'shrink-0 text-[10px] font-medium ' + style.text}>
          {t(style.label)}
        </span>
        <span className="min-w-0 max-w-[45%] truncate text-[11.5px] font-medium text-ink-strong" title={fromName}>
          {fromName}
        </span>
        {toName && (
          <span className="inline-flex min-w-0 items-center gap-0.5 text-[10.5px] text-ink-faint">
            <ArrowRight size={9} className="shrink-0" aria-hidden="true" />
            <span className="max-w-[150px] truncate" title={toName}>
              {toName}
            </span>
          </span>
        )}
        {!hideTime && (
          <span className="shrink-0 text-[9.5px] tabular-nums text-ink-faint/80">{timeOf(ts)}</span>
        )}
        {usage && <UsageChip usage={usage} />}
      </div>
    </>
  )
}

/** Body props without the fields the row itself supplies, plus the role display name */
export type UnitBody = Omit<MessageRowProps, 'm' | 'msgRefs' | 'flash' | 'streaming'> & {
  agentName: string
}

/**
 * One part of a message, drawn under the identity line.
 *
 * The first unit carries attachments / the quote; the last carries the delivery ledger. Process
 * parts get a hairline inset so the boundary between 'what it said' and 'what it did' is visible
 * without a second label.
 */
export function MindUnitRow({
  m,
  item,
  index,
  count,
  external,
  body,
  msgRefs,
  flash,
  streaming,
  hideHeader,
  showTime,
  workMarker,
  transfer,
  channelKey,
  hideTime,
}: {
  m: ConversationMessage
  item: MindUnitItem
  index: number
  count: number
  external: boolean
  body: UnitBody
  msgRefs?: MessageRowProps['msgRefs']
  flash: boolean
  streaming: boolean
  /** Work steps carry no identity line: their episode prints it once */
  hideHeader?: boolean
  /** Work steps print a small time on the line's right, since the episode header only spans a range */
  showTime?: boolean
  /** Which work this step belongs to (also set by the episode on its container) */
  workMarker?: string
  /** work-in (task handed to the work) / work-out (deliverable back): direction keeps its own colour */
  transfer?: WorkTransfer
  /** Channel as the owner sees it: a work step has no envelope of its own, only the work marker */
  channelKey?: MindChannelKey
  /** Streaming temp messages have no real persisted time */
  hideTime?: boolean
}) {
  const first = index === 0
  const last = index === count - 1
  const part = partOf(item)
  const isBody = part?.type === 'text' || part?.type === 'notice' || item?.type === 'inject'
  const meta = first && !hideHeader && m.channel ? channelMetaLineOf(m.channel) : ''
  const usage = first && !hideHeader ? m.usage : undefined
  const isProcess = !isBody
  /*
   * Only external message bodies need the 400px collapse; thinking / tool rows already keep their
   * own disclosure, and wrapping a second layer around them gives one tool two 'expand' buttons.
   */
  const collapseText = external && isBody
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
      data-mind-ts={first ? m.ts : undefined}
      data-mind-part-type={item?.type ?? 'empty'}
      data-work-marker={workMarker}
      data-work-transfer={transfer}
      data-mind-collapsible={collapseText ? 'true' : undefined}
      data-mind-expanded={collapseText ? (expanded ? 'true' : 'false') : undefined}
      className={
        'relative min-w-0 ' +
        (isProcess ? 'pl-3 ' : '') +
        (isProcess && first ? 'mt-0.5 ' : '') +
        (body.faded ? 'opacity-55 ' : '')
      }
    >
      {isProcess && (
        <span
          aria-hidden="true"
          className={
            'absolute inset-y-0 left-0 w-px ' +
            (transfer === 'work-in'
              ? 'bg-amber-500/45 '
              : transfer === 'work-out'
                ? 'bg-violet-500/45 '
                : 'bg-line/50 ')
          }
        />
      )}
      {!hideHeader && first && (
        <MindIdentityLine
          fromName={workMarker?.trim() || fromNameOf(m, body.agentName, t('Agents'))}
          toName={workMarker?.trim() ? body.agentName : toNameOf(m, body.agentName)}
          channelKey={channelKey ?? channelKeyOf(m)}
          meta={meta}
          usage={usage}
          hideTime={hideTime}
          ts={m.ts}
        />
      )}
      {showTime && (
        <span className="float-right ml-2 mt-0.5 text-[9px] tabular-nums text-ink-faint/70">{timeOf(m.ts)}</span>
      )}
      <div ref={measureRef} className={collapseText && !expanded ? 'max-h-[400px] overflow-hidden' : ''}>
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
          className="mt-1 cursor-pointer text-[10.5px] text-ink-faint transition hover:text-seal"
        >
          {expanded ? t('Collapse') : t('Show all')}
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
  /** Work message: marks the owning work; the work episode normally renders these, not this row */
  work?: MindWorkMessageMeta
  /** Streaming temp messages have no real persisted time, so the header omits the timestamp */
  hideTime?: boolean
}) {
  useLocale()
  const { msgRefs, prelude, ...body } = rest
  const units = useMemo(() => unitsOf(m, prelude), [m, prelude])
  const external = isExternal(m, work)
  const channelKey = channelKeyOf(m, work)
  const style = MIND_CHANNEL_STYLE[channelKey]
  const transfer = workTransferOf(m) ?? undefined
  return (
    <article
      data-mind-entry={channelKey}
      data-mind-ts={m.ts}
      data-work-message={work?.id}
      data-work-marker={work?.name}
      data-work-transfer={transfer}
      className="relative flex min-w-0 gap-2 px-1 py-1.5"
    >
      <span aria-hidden="true" className="relative flex w-2 shrink-0 justify-center">
        <span className={'absolute top-[7px] h-[6px] w-[6px] rounded-full ' + style.dot} />
        <span
          className={
            'absolute bottom-0 left-1/2 top-[15px] w-px -translate-x-1/2 ' +
            (transfer === 'work-in'
              ? 'bg-amber-500/45'
              : transfer === 'work-out'
                ? 'bg-violet-500/45'
                : 'bg-line/45')
          }
        />
      </span>
      <div className={'min-w-0 flex-1 ' + (faded ? 'opacity-55' : '')}>
        {units.map((item, index) => (
          <MindUnitRow
            key={`${m.id}:unit:${index}`}
            m={m}
            item={item}
            index={index}
            count={units.length}
            external={external}
            body={{ ...body, agentName, faded, fill }}
            msgRefs={msgRefs}
            flash={flash}
            streaming={streaming}
            workMarker={work?.name}
            transfer={transfer}
            channelKey={channelKey}
            hideTime={hideTime}
          />
        ))}
      </div>
    </article>
  )
})
/**
 * A work episode: every message one work produced, in one block.
 *
 * Before this, a work running for ten minutes put a 'Work · node release cleanup' badge on every
 * single row it emitted — the mind list read as a column of identical labels with a few lines of
 * content between them. The work name is said once now: the episode header carries it, its status,
 * how many steps it took and the time range; the steps below hang in an indent with only their
 * content (and a small time), the same way thinking / tool parts hang under a message.
 *
 * Collapsing hides the steps but keeps every one of them in the DOM, because the locate rail and
 * the flash effect address individual messages: a collapsed step is a `display:none` wrapper, not
 * an unmounted subtree.
 */
import { useEffect, useRef, useState } from 'react'
import { ChevronRight, Wrench } from 'lucide-react'
import { MindUnitRow, type UnitBody } from './MindMessageRow'
import { unitsOf } from './mindUnits'
import type { MessageRowProps } from './MessageBubble'
import type { WorkTimelineMessage } from './MessageList'
import { t, useLocale } from '../../../i18n'

function timeOf(ts: number): string {
  return new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

export interface MindWorkEpisodeProps {
  workId: string
  workName: string
  items: WorkTimelineMessage[]
  agentName: string
  msgRefs?: MessageRowProps['msgRefs']
  flashId?: string | null
  body: Omit<MessageRowProps, 'm' | 'msgRefs' | 'flash' | 'streaming'>
}

export function MindWorkEpisode({
  workId,
  workName,
  items,
  agentName,
  msgRefs,
  flashId,
  body,
}: MindWorkEpisodeProps) {
  useLocale()
  const [open, setOpen] = useState(true)
  /*
   * A new step arrives while the reader has the episode folded: unfold it. A work that keeps
   * emitting behind a closed header looks stuck, which is exactly the doubt this list is meant to
   * remove.
   */
  const count = items.length
  const prevCount = useRef(count)
  useEffect(() => {
    if (count > prevCount.current) setOpen(true)
    prevCount.current = count
  }, [count])

  if (!count) return null
  const firstTs = items[0]?.ts ?? 0
  const lastTs = items[count - 1]?.ts ?? firstTs
  const range = count > 1 ? `${timeOf(firstTs)} – ${timeOf(lastTs)}` : timeOf(firstTs)
  const bodyWithName: UnitBody = { ...body, agentName }

  return (
    <section
      data-work-episode={workId}
      data-work-message={workId}
      data-mind-ts={firstTs}
      data-work-marker={workName}
      data-work-episode-open={open ? 'true' : 'false'}
      className="my-1.5 min-w-0 rounded-lg border border-line/45 bg-card/35"
    >
      <button
        type="button"
        data-work-episode-toggle
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full min-w-0 cursor-pointer items-center gap-1.5 px-2 py-1.5 text-left"
        title={open ? t('Collapse this work') : t('Expand this work')}
      >
        <ChevronRight
          size={12}
          aria-hidden="true"
          className={
            'shrink-0 text-ink-faint transition-transform duration-200 ' + (open ? 'rotate-90' : '')
          }
        />
        <Wrench size={10} className="shrink-0 text-amber-600/80" aria-hidden="true" />
        <span className="shrink-0 text-[9.5px] font-medium uppercase tracking-wide text-amber-700/85">
          {t('Work')}
        </span>
        <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-ink-strong" title={workName}>
          {workName}
        </span>
        <span className="shrink-0 text-[9.5px] tabular-nums text-ink-faint">
          {t('{0} steps', count)}
        </span>
        <span className="shrink-0 text-[9.5px] tabular-nums text-ink-faint/80">{range}</span>
      </button>
      <div className={'moji-fold' + (open ? ' moji-fold-open' : '')} data-work-episode-body>
        <div>
          <div className="pb-1.5 pl-2 pr-2">
            {items.map((item) => {
              const units = unitsOf(item.m, undefined)
              return units.map((unit, index) => (
                <MindUnitRow
                  key={`${item.m.id}:unit:${index}`}
                  m={item.m}
                  item={unit}
                  index={index}
                  count={units.length}
                  external
                  body={bodyWithName}
                  msgRefs={msgRefs}
                  flash={flashId === item.m.id}
                  streaming={false}
                  hideHeader
                  showTime={index === 0}
                />
              ))
            })}
          </div>
        </div>
      </div>
    </section>
  )
}
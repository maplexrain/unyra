/**
 * The message list JSX segment: empty state, summary divider, the entries themselves, streaming
 * content and the running indicator.
 *
 * Rewritten together with the mind page: the list no longer maps 'message → row'. It maps a
 * **timeline model** (`mindTimeline.buildMindEntries`) to three block kinds — a divider for
 * workflow instructions, one entry per ordinary message, and one work episode per stretch of work.
 * The mind page and the chat page share the model; only the row components differ (MindMessageRow
 * draws a rail and an identity line, MessageRow draws the chat bubble).
 *
 * Split into a hook (rather than a component directly) to satisfy oxlint's fast-refresh rule: one
 * .tsx exports the component only; other things (here MessageListProps) go in MessageList.tsx.
 */

import { useMemo } from 'react'
import { Sparkles } from 'lucide-react'
import WaveBars from '../../WaveBars'
import { CompactionDivider } from './CompactionDivider'
import { HiddenDivider, MessageRow, Parts } from './MessageBubble'
import { MindMessageRow } from './MindMessageRow'
import { MindWorkEpisode } from './MindWorkEpisode'
import { buildMindEntries } from './mindTimeline'
import { useRecentWindow } from './useRecentWindow'
import type { MessageListProps } from './MessageList'
import { t } from '../../../i18n'

/**
 * Empty-state copy table (key = role id): title, one-line purpose, optional 'you can say it
 * this way' suggestion. Conversable roles get a suggestion (the user can type directly);
 * workflow-driven roles do not (the input area is locked).
 */
const EMPTY_COPY: Record<string, { ready: string; body: string; suggestions?: string[] }> = {
  tutor: {
    ready: 'Tutor is ready',
    body: 'Ask questions about the current concept on the fly, work through derivations, or draft notes',
    suggestions: ['Explain this concept with plain examples', 'Help me outline the key points and save them to notes', 'Draft a quick quiz on the hard parts'],
  },
  dispatcher: {
    ready: 'Assistant is ready',
    body: 'I only coordinate: tell me your request and I dispatch it to the right agent or work and track delivery; I do not handle the task myself.',
    suggestions: ['Dispatch my request', 'Which work items are running?', 'Check the exam agent\'s progress'],
  },
  examiner: {
    ready: 'Exam agent is ready',
    body: 'Handles exam authoring and grading (triggered by workflows or role dispatch), delivering papers and mistake explanations',
  },
  designer: {
    ready: 'Design agent is ready',
    body: 'Handles video classrooms and super labs (triggered by workflows or role dispatch), delivering visuals to spec',
  },
}

export function useMessageList({
  messages,
  summaryStart,
  summary,
  summaryOpen,
  setSummaryOpen,
  streaming,
  running,
  loopLabel,
  flashId,
  msgRefs,
  onResumeNotice,
  setBubblePreview,
  onOpenFile,
  onSelectPrompt,
  goalId,
  emptyVoice,
  emptyName,
  mind = false,
  agentName = '',
  workMessages = [],
  resetKey = '',
}: MessageListProps) {
  /*
   * The timeline model is rebuilt only after the inputs change: while a turn streams, `messages`
   * keeps its identity (the growing text goes through `streaming`), so the memoized rows are not
   * wiped on every chunk.
   */
  const { entries, pending } = useMemo(
    () => buildMindEntries({ messages, workMessages, mind, labelOf: (raw) => t(raw) }),
    [messages, workMessages, mind],
  )
  /*
   * Only the recent screen is mounted: messages still live in the store (search / locate / export
   * as before), the DOM just no longer lays tens of thousands at once. The window counts **units**,
   * not entries: a work episode can hold forty steps, and counting it as one entry would mount the
   * whole run. `unitsOf` therefore decides how much of the head to drop, trimming an episode from
   * the front when the boundary falls inside it.
   */
  const unitCounts = entries.map((entry) => (entry.kind === 'episode' ? entry.items.length : 1))
  const totalUnits = unitCounts.reduce((sum, n) => sum + n, 0)
  const { start, hasOlder, sentinelRef } = useRecentWindow(totalUnits, resetKey)
  const visible = useMemo(() => {
    if (start <= 0) return entries
    const out: typeof entries = []
    let dropped = 0
    entries.forEach((entry, index) => {
      const count = unitCounts[index]
      if (dropped >= start) {
        out.push(entry)
        return
      }
      const remaining = start - dropped
      dropped += count
      if (entry.kind !== 'episode' || remaining >= count) return
      // Boundary inside this episode: keep its tail, so the mount budget stays honest
      out.push({ ...entry, items: entry.items.slice(remaining) })
    })
    return out
  }, [entries, start, unitCounts])
  const emptyCopy = EMPTY_COPY[emptyVoice ?? 'tutor'] ?? EMPTY_COPY.tutor
  const suggestions = useMemo(() => emptyCopy.suggestions ?? [], [emptyCopy])
  /* Stable body object for the work episodes: rebuilding it per episode would wipe their memo */
  const episodeBody = useMemo(
    () => ({ faded: false, setBubblePreview, onResumeNotice, onOpenFile, goalId }),
    [setBubblePreview, onResumeNotice, onOpenFile, goalId],
  )

  return (
    <>
      {messages.length === 0 && !streaming && (
        <div className="my-auto flex flex-col items-center justify-center px-4 py-8 text-center select-none animate-in fade-in duration-300">
          <div className="flex h-11 w-11 items-center justify-center text-seal/80">
            <Sparkles size={26} className="stroke-[1.6]" />
          </div>
          <h4 className="mt-2 text-[14.5px] font-medium tracking-wide text-ink-strong">
            {emptyName?.trim() ? emptyName.trim() + ' · ' + t(emptyCopy.ready) : t('Tutor is ready')}
          </h4>
          <p className="mt-1 max-w-[280px] text-[12px] leading-relaxed text-ink-soft">
            {t(emptyCopy.body)}
          </p>
          {suggestions.length > 0 && (
            <div className="mt-5 flex flex-col items-center gap-2 text-[11.5px] text-ink-faint">
              <span className="text-[11px] text-ink-faint/70">{t('Try saying:')}</span>
              <div className="flex max-w-[340px] flex-wrap items-center justify-center gap-1.5">
                {suggestions.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => onSelectPrompt?.(item)}
                    className="cursor-pointer rounded-full px-2.5 py-1 text-[11.5px] text-ink-soft transition-colors duration-150 hover:text-seal"
                  >
                    “{t(item)}”
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Top sentinel: load another page before entering the viewport; the source stays in the store */}
      {hasOlder ? (
        <div className="mb-2 flex items-center justify-center text-[10.5px] text-ink-faint">
          {t('Scroll up to load earlier messages…')}
        </div>
      ) : null}
      <div ref={sentinelRef} aria-hidden="true" className="h-px w-full" />

      {/* Summary card always on top: after compression it is the first message */}
      {summary && (
        <CompactionDivider summary={summary} open={summaryOpen} onToggle={() => setSummaryOpen((v) => !v)} />
      )}

      <div data-mind-timeline={mind ? 'true' : undefined} className={mind ? 'flex flex-col' : ''}>
        {visible.map((entry) => {
          if (entry.kind === 'episode') {
            return (
              <MindWorkEpisode
                key={entry.key}
                workId={entry.workId}
                workName={entry.workName}
                items={entry.items}
                agentName={agentName}
                msgRefs={msgRefs}
                flashId={flashId}
                body={episodeBody}
              />
            )
          }
          const seg = entry.seg
          /*
           * One entry per message, the row itself memoed (see MessageRow): everything that can
           * change is in props, so a streaming re-render skips the unchanged subtrees.
           */
          if (seg.kind === 'marks') {
            return (
              <HiddenDivider
                key={entry.key}
                msgs={seg.msgs}
                faded={seg.start < summaryStart}
                flash={seg.msgs.some((m) => m.id === flashId)}
                msgRefs={msgRefs}
              />
            )
          }
          const m = seg.m
          const rowProps = {
            m,
            prelude: seg.prelude,
            faded: seg.at < summaryStart,
            flash: flashId === m.id,
            msgRefs,
            onResumeNotice,
            setBubblePreview,
            onOpenFile,
            goalId,
          }
          return mind ? (
            <MindMessageRow key={entry.key} {...rowProps} agentName={agentName} />
          ) : (
            <MessageRow key={entry.key} {...rowProps} />
          )
        })}
      </div>

      {streaming && streaming.length > 0 &&
        (mind ? (
          <MindMessageRow
            m={{
              id: 'live:role',
              role: 'assistant',
              ts: 0,
              parts: streaming,
            }}
            hideTime
            agentName={agentName}
            faded={false}
            flash={false}
            setBubblePreview={setBubblePreview}
            onOpenFile={onOpenFile}
            goalId={goalId}
            prelude={pending.length ? pending : undefined}
            streaming
          />
        ) : (
          <div className="mb-4">
            {/*
             * The turn not yet persisted: accumulated prompt injections go here — same position as
             * merging into the reply after persistence, so nothing jumps when the turn closes.
             */}
            <Parts parts={streaming} prelude={pending.length ? pending : undefined} streaming={true} />
          </div>
        ))}

      {/* Injection with no reply to attach to yet: forms its own group */}
      {pending.length > 0 && !(streaming && streaming.length > 0) && (
        <div className="mb-4">
          <Parts parts={[]} prelude={pending} />
        </div>
      )}

      {/*
       * The running indicator hangs below the last entry. Its point is to prove 'it is not stuck' —
       * thinking and tools can be quiet for ten-plus seconds.
       */}
      {running && (
        <div className="moji-in-soft mb-4 flex items-center gap-2.5 text-[12.5px] text-ink-faint">
          <WaveBars className="text-seal" />
          <span className="moji-sheen">{loopLabel}</span>
        </div>
      )}
    </>
  )
}
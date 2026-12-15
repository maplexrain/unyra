/**
 * The message list JSX segment: empty state, summary divider, each message (including the
 * hidden-instruction divider), streaming content and the thinking ellipsis bar.
 *
 * Moved out whole from AgentPanel's return, only swapping 'who calls it' for props: edit /
 * delete / open-large-image still callback up; the edit box and action buttons stay in their
 * original positions. The locate-rail DOM is not here — it mounts on the whole panel, see
 * MsgRail.tsx.
 *
 * Split into a hook (rather than a component directly) to satisfy oxlint's fast-refresh rule:
 * one .tsx exports the component only; other things (here MessageListProps) go in MessageList.tsx.
 *
 * Each message itself (drawing and memo) lives in MessageRow in MessageBubble.tsx; here they
 * are only laid in a column.
 */

import { useMemo, useRef } from 'react'
import { Sparkles } from 'lucide-react'
import WaveBars from '../../WaveBars'
import { CompactionDivider } from './CompactionDivider'
import { HiddenDivider, MessageRow, Parts } from './MessageBubble'
import { MindMessageRow } from './MindMessageRow'
import { useRecentWindow } from './useRecentWindow'
import type { MessageListProps, WorkTimelineMessage } from './MessageList'
import type { InjectItem } from './partGroups'
import type { ConversationMessage } from '../../../agent/types'
import { isPromptInject } from '../../../agent/messageKind'
import { t } from '../../../i18n'

/**
 * Slice the message list into render segments.
 *
 * The two kinds of hidden messages go to **different places** in the UI (criterion in
 * agent/messageKind):
 * - **Workflow instructions** (paper / grading / lecture / compress…): grouped by **adjacency**
 *   into one segment, drawn with a divider bar. Adjacent ones merge into one — a workflow
 *   firing twice in a row, drawn separately, would be two tight horizontal lines.
 * - **Prompt injections** (persona / document format / skill library / prompt module): no
 *   divider bar; collected and handed to **the immediately following mentor reply**, laid out
 *   item by item at the front. They are on the same layer as thinking and tool calls (why this
 *   turn answers as it does); cramming them onto the divider line used to overflow that line.
 *
 * If the collected ones hit a message **sent by the user themselves**, they carry on down: they
 * were injected for 'this turn's answer', so following the answer makes sense. If there is no
 * reply in the whole segment (user just sent it, mentor has not spoken), the caller hands them
 * to the streaming segment in progress (see the returned pending).
 */
type Segment =
  | { kind: 'marks'; msgs: ConversationMessage[]; start: number }
  | { kind: 'row'; m: ConversationMessage; at: number; prelude?: InjectItem[] }

/** Mind list display order: role segments and work messages mixed by timestamp; the latter do not participate in context */
type TimelineItem =
  | { kind: 'segment'; key: string; ts: number; seq: number; seg: Segment }
  | {
      kind: 'work'
      key: string
      ts: number
      seq: number
      item: WorkTimelineMessage
      /** Stable work identity object: avoid rebuilding on every render and wiping the memoized MindMessageRow subtree */
      work: { id: string; name: string }
    }

/** Hidden message → the one in the process row (label takes mark, body takes the original text that entered context) */
function toInjectItem(m: ConversationMessage): InjectItem {
  return {
    type: 'inject',
    id: m.id,
    label: t(m.mark ?? '提示词注入'),
    text: m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n\n').trim(),
  }
}

function toSegments(messages: ConversationMessage[]): { segments: Segment[]; pending: InjectItem[] } {
  const segments: Segment[] = []
  /** Prompt injections collected but not yet handed to any reply */
  let pending: InjectItem[] = []
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]
    if (m.hidden) {
      if (isPromptInject(m)) {
        pending.push(toInjectItem(m))
        continue
      }
      const last = segments[segments.length - 1]
      if (last && last.kind === 'marks') last.msgs.push(m)
      else segments.push({ kind: 'marks', msgs: [m], start: i })
      continue
    }
    if (m.role === 'assistant' && pending.length) {
      segments.push({ kind: 'row', m, at: i, prelude: pending })
      pending = []
      continue
    }
    segments.push({ kind: 'row', m, at: i })
  }
  return { segments, pending }
}

/**
 * Empty-state copy table (key = role id): title, one-line purpose, optional 'you can say it
 * this way' suggestion. Conversable roles get a suggestion (the user can type directly);
 * workflow-driven roles do not (the input area is locked).
 */
const EMPTY_COPY: Record<string, { ready: string; body: string; suggestions?: string[] }> = {
  tutor: {
    ready: '导师龟已就绪',
    body: '针对当前知识点随思提问、拆解推导或生成笔记',
    suggestions: ['用直白的例子解释这个概念', '帮我梳理要点并整理进笔记', '针对难点出一道随堂小测验'],
  },
  dispatcher: {
    ready: '助理龟已就绪',
    body: '我只做调度：把需求说给我，我分派给合适的 Agent 或 work，并跟踪到交付；具体任务不由我处理。',
    suggestions: ['把我的需求分派出去', '现在有哪些 work 在跑？', '查一下做题龟现在的进度'],
  },
  examiner: {
    ready: '做题龟已就绪',
    body: '承接出卷与阅卷任务（工作流与 role 派单触发），照规程交付试卷与错题讲解',
  },
  designer: {
    ready: '设计龟已就绪',
    body: '承接视频化课堂与超级实验室（工作流与 role 派单触发），画面按规程交付',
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
  /** Empty state per role: voice id (role id) and display name; omit for the mentor definition (old callers need no change) */
  emptyVoice,
  emptyName,
  mind = false,
  agentName = '',
  workMessages = [],
  resetKey = '',
}: MessageListProps) {
  /*
   * Work identity objects cached by workId: whenever the work task updates, the upstream rebuilds
   * the whole workMessages / timeline array; if `{id,name}` were built for each, the memoized
   * MindMessageRows would be wiped wholesale.
   */
  const workMetaRef = useRef<Map<string, { id: string; name: string }>>(new Map())
  /*
   * Segments are recomputed only after messages change: while streaming, the messages identity
   * stays stable (the growing segment goes through streaming, see AgentPanel), so the prelude
   * array identity is stable too — memoized message rows are not wiped by a re-render on every
   * chunk.
   */
  const { segments, pending } = useMemo(() => toSegments(messages), [messages])
  /** Work messages are display-only: filter hidden items, insert between role messages by timestamp, never write back to messages. */
  const workRows = useMemo(
    () => (mind ? workMessages.filter(({ m }) => !m.hidden) : []),
    [mind, workMessages],
  )
  const timeline = useMemo(() => {
    const workMetaOf = (id: string, name: string): { id: string; name: string } => {
      const cached = workMetaRef.current.get(id)
      if (cached && cached.name === name) return cached
      const next = { id, name }
      workMetaRef.current.set(id, next)
      return next
    }
    /*
     * Mix strictly by original ts: work and role share one timeline, no grouping by work and no
     * rewriting sort values to preserve some work's conversation order. Equal ts are ordered
     * stably by entry order in the timeline.
     */
    const items: TimelineItem[] = []
    segments.forEach((seg, index) => {
      items.push({
        kind: 'segment',
        key: seg.kind === 'marks' ? 'marks:' + seg.msgs[0].id : 'row:' + seg.m.id,
        ts: (seg.kind === 'marks' ? seg.msgs[0]?.ts : seg.m.ts) ?? 0,
        seq: index,
        seg,
      })
    })
    workRows.forEach((item, index) => {
      items.push({
        kind: 'work',
        key: 'work:' + item.workId + ':' + item.m.id,
        ts: item.ts,
        seq: segments.length + index,
        item,
        work: workMetaOf(item.workId, item.workName),
      })
    })
    return items.sort((a, b) => a.ts - b.ts || a.seq - b.seq)
  }, [segments, workRows])
  /*
   * Only the recent screen is mounted: full messages / workMessages still live in the store
   * (search / locate / export as before), but the DOM no longer lays tens of thousands at once.
   * The mind list and group chat share the same window strategy; the window unit is the
   * 'already-mixed timeline entry' — however many work messages there are, only the recent page
   * mounts.
   */
  const { start, hasOlder, sentinelRef } = useRecentWindow(timeline.length, resetKey)
  const visibleTimeline = timeline.slice(start)
  const emptyCopy = EMPTY_COPY[emptyVoice ?? 'tutor'] ?? EMPTY_COPY.tutor
  const suggestions = useMemo(() => emptyCopy.suggestions ?? [], [emptyCopy])

  return (
    <>
      {messages.length === 0 && !streaming && (
        <div className="my-auto flex flex-col items-center justify-center px-4 py-8 text-center select-none animate-in fade-in duration-300">
          <div className="flex h-11 w-11 items-center justify-center text-seal/80">
            <Sparkles size={26} className="stroke-[1.6]" />
          </div>
          <h4 className="mt-2 text-[14.5px] font-medium tracking-wide text-ink-strong">
            {emptyName?.trim() ? emptyName.trim() + ' · ' + t(emptyCopy.ready) : t('导师龟已就绪')}
          </h4>
          <p className="mt-1 max-w-[280px] text-[12px] leading-relaxed text-ink-soft">
            {t(emptyCopy.body)}
          </p>
          {suggestions.length > 0 && (
          <div className="mt-5 flex flex-col items-center gap-2 text-[11.5px] text-ink-faint">
            <span className="text-[11px] text-ink-faint/70">{t('可以这样对我说：')}</span>
            <div className="flex flex-wrap items-center justify-center gap-1.5 max-w-[340px]">
              {suggestions.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => onSelectPrompt?.(item)}
                  className="rounded-full px-2.5 py-1 text-[11.5px] text-ink-soft transition-colors duration-150 hover:text-seal cursor-pointer"
                >
                  “{item}”
                </button>
              ))}
            </div>
          </div>
          )}
        </div>
      )}

      {/* Top sentinel: load another page 120px before entering the viewport; source still in the store, scrolling back can keep loading */}
      {hasOlder ? (
        <div className="mb-2 flex items-center justify-center text-[10.5px] text-ink-faint">
          向上滚动加载更早的消息…
        </div>
      ) : null}
      <div ref={sentinelRef} aria-hidden="true" className="h-px w-full" />

      {/* Summary card always on top: after compression it is the first message (old messages all inactive, display only) */}
      {summary && (
        <CompactionDivider summary={summary} open={summaryOpen} onToggle={() => setSummaryOpen((v) => !v)} />
      )}

      {visibleTimeline.map((item) => {
        if (item.kind === 'work') {
          return (
            <MindMessageRow
              key={item.key}
              m={item.item.m}
              agentName={agentName}
              faded={false}
              flash={flashId === item.item.m.id}
              msgRefs={msgRefs}
              onResumeNotice={onResumeNotice}
              setBubblePreview={setBubblePreview}
              onOpenFile={onOpenFile}
              goalId={goalId}
              work={item.work}
            />
          )
        }

        const seg = item.seg
/*
 * One message per row, the row itself memoed (see MessageRow in MessageBubble):
 * what can change (the message body, inactive state, flash state, pending-delete state,
 * editing text, and the prompt injections merged into the process group) is all in props;
 * on streaming hop-by-hop re-render, the unchanged ones skip the whole subtree.
 */
        if (seg.kind === 'marks') {
          return (
            <HiddenDivider
              key={item.key}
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
          <MindMessageRow key={item.key} {...rowProps} agentName={agentName} />
        ) : (
          <MessageRow key={item.key} {...rowProps} />
        )
      })}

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
 * merging into the reply after persistence, so the user does not see those lines 'jump'
 * when this turn closes.
*/}
            <Parts parts={streaming} prelude={pending.length ? pending : undefined} streaming={true} />
          </div>
        ))}

      {/* Injection with no streaming content and no reply to attach to (rare: user just sent, mentor has not spoken): forms its own group */}
      {pending.length > 0 && !(streaming && streaming.length > 0) && (
        <div className="mb-4">
          <Parts parts={[]} prelude={pending} />
        </div>
      )}

      {/*
 * Wavy bar while the loop runs: hangs below the last message (or the currently streaming
 * segment). Its point is to 'prove it is not stuck' — thinking and tool execution can be
 * quiet for ten-plus seconds; without this feedback the user thinks it broke. Unmounts as
 * soon as running ends.
*/}
        {running && (
          <div className="moji-in-soft mb-4 flex items-center gap-2.5 text-[12.5px] text-ink-faint">
            <WaveBars className="text-seal" />
      {/*
 * moji-sheen: a looping highlight sweeping across the text (see styles/motion.css).
 * It carries its own text color (gradient clipped into the glyphs), so no text-* class is
 * needed here; when the reduce-motion preference is off, that line falls back to ink-faint.
*/}
            <span className="moji-sheen">{loopLabel}</span>
          </div>
        )}
    </>
  )
}

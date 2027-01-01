/**
 * What one message looks like: quote, attachments in the bubble, action buttons, edit box, and
 * in the body the thinking / tool-call / injected prompt modules and text blocks, notice blocks,
 * plus the 'back to latest' at the list's bottom-right.
 *
 * Layering and color rules: **in the chat layer only the user message keeps its bubble proper**
 * (same-hue, one-darker tinted rounded background); everything else is shell-less; the mind
 * layer drops even the user bubble. The mentor's body, thinking bubbles and tool-call bubbles
 * carry no border or background; layering is by layout and indent. Thinking, tool and prompt
 * injections lay out **item by item**, no longer wrapped first in a 'thinking & tools · N steps'
 * group container.
 *
 * All pure presentational components — they only read props and change no state; message data,
 * edit and delete are passed down by AgentPanel through MessageList.
 *
 * The single-message layer (MessageRow) is memoized: on every streaming chunk the parent
 * re-renders once; unchanged history messages should not trigger a whole subtree reconcile again.
 */

import { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Quote,
} from 'lucide-react'
import type { AgentPart, ConversationMessage, MessageImage, MessageQuote } from '../../../agent/types'
import MarkdownView from '../../MarkdownView'
import UsageLine from '../UsageLine'
import { renderNote } from '../../../lib/markdown'
import { focusQuote } from '../../../lib/quoteFocus'
import { BubbleFile } from './Images'
import { MessageMediaGrid } from './MessageMedia'
import { isVideoFile } from './messageMediaLayout'
import { DeliveryBlock } from './DeliveryBlock'
import { ToolCard } from './ToolCard'
import { WebToolBlock } from './WebToolBlock'
import { lastLineOf } from './preview'
import { useFold } from './useFold'
import { isInterruptedNotice } from '../../../learn/agent/inflight'
import { flattenParts, type InjectItem } from './partGroups'
import { openChipRef, type ChipPayload } from '../../../lib/docChip'
import { MessageSpeakButton } from '../../tts/MessageSpeakButton'
import { chipLabel, chipSvg, chipToken, maskChipTokens, restoreChipTokens, splitChips } from '../../../lib/chipSyntax'
import { promptModuleTitleOf } from '../../../learn/ai/promptModules'
import { splitParagraphs } from './paragraphBuffer'
import { t, useLocale } from '../../../i18n'

/**
 * All inputs for one message in the list.
 *
 * Pass only **this message's own** things: the full messages array, the whole editing state and
 * confirmDel do not come down — their identity changes on any change, which defeats memo.
 * faded / flash / confirming / editingText are values the parent computed for this message
 * (algorithm identical to before the split).
 */
export interface MessageRowProps {
  m: ConversationMessage
  /** This one is before the inactivation boundary: already folded into the summary, display only (one shade lighter) */
  faded: boolean
  /** The one just jumped to from the locate rail: flash once */
  flash: boolean
  /**
   * The prompt injections made before this turn (persona / document format / skill library /
   * prompt module, see agent/messageKind). They lay out item by item at the very front of the
   * reply, on the same layer as thinking and tool calls, instead of drawing a separate divider
   * bar in the conversation stream.
   * Synthesized by useMessageList from hidden messages; identity changes only after messages
   * change.
   */
  prelude?: InjectItem[]
  /** Each message's DOM: needed by the locate rail and scaling (MindMessageRow registers this inner copy) */
  msgRefs?: React.RefObject<Map<string, HTMLDivElement>>
  /** 'Continue' next to the interruption note: resume an interrupted turn (see AgentPanel; mounted only on the body's NoticeBlock) */
  onResumeNotice?: () => void
  setBubblePreview: React.Dispatch<React.SetStateAction<MessageImage | null>>
  /** Open the file / image attachment in a tab on click */
  onOpenFile?: (pathOrRel: string, title?: string) => void
  /** Target id: used by the delivery component to locate node documents, avoiding pointer confusion between same-named nodes across targets */
  goalId?: string
  /** Mind layer: drop the chat bubble and chat actions; the message-row header is provided separately by MindMessageRow */
  mind?: boolean
  /** In the mind layer it fills the whole row (external agent / work messages are no longer limited to the 450px bubble width) */
  fill?: boolean
  /** Streaming in progress: affects only the body caret layout, not the message structure */
  streaming?: boolean
}

/**
 * One message: the divider between user bubble / mentor reply / mentor action. Originally
 * written inside useMessageList's map; moved out only so it can be memoized — DOM structure and
 * class names are unchanged (Fragment swapped for a component, no extra node).
 */
export const MessageRow = memo(function MessageRow({
  m,
  faded,
  flash,
  prelude,
  msgRefs,
  onResumeNotice,
  setBubblePreview: _setBubblePreview,
  onOpenFile,
  goalId,
  mind = false,
  fill = false,
  streaming = false,
}: MessageRowProps) {
  useLocale()
  const fadedCls = faded ? ' opacity-55' : ''
  const messageText = m.parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n\n')

  if (m.role === 'user') {
    const hasMedia = Boolean(m.images?.length || (m.files ?? []).some((f) => isVideoFile(f)))
    const bubbleVisible = Boolean(messageText.trim() || hasMedia || m.quote)
    return (
      <div
        ref={(el) => {
          if (!msgRefs?.current) return
          if (el) msgRefs.current.set(m.id, el)
          else msgRefs.current.delete(m.id)
        }}
        className={
          'moji-message-in group flex gap-1.5 ' +
          (mind ? 'mb-1 items-start justify-start' : 'mb-3 items-end justify-end') +
          fadedCls
        }
      >
        {!mind && <MessageActions text={messageText} />}
        <div
          className={
            mind
              ? 'min-w-0 ' + (fill ? 'flex-1' : 'max-w-[450px]')
              : 'max-w-[450px] rounded-lg ' + (flash ? 'moji-msg-flash' : '')
          }
        >
          {m.quote && <QuoteChip quote={m.quote} />}
          {bubbleVisible ? (
            <div
              className={
                mind
                  ? 'text-[13px] leading-relaxed text-ink select-text'
                  : 'moji-bubble-outline rounded-lg bg-bubble-user px-3.5 py-2 text-[13px] leading-relaxed text-ink-strong select-text'
              }
            >
              <Parts parts={m.parts} prelude={prelude} onResumeNotice={onResumeNotice} />
              {/* Images / videos embedded at the bubble's inner bottom, same grid as group chat and direct chat */}
              <MessageMediaGrid images={m.images} files={m.files} />
            </div>
          ) : null}
          {/* Non-image / video files attach below the bubble's outer bottom side */}
          {(m.files ?? []).some((f) => !isVideoFile(f)) && (
            <div className={'mt-1 flex flex-wrap gap-1.5 ' + (mind ? 'justify-start' : 'justify-end')}>
              {(m.files ?? [])
                .filter((f) => !isVideoFile(f))
                .map((file, idx) => (
                  <BubbleFile
                    key={file.uuid ?? `${file.name}-${idx}`}
                    file={file}
                    onOpen={() => {
                      const target = file.rel || file.path
                      if (target) onOpenFile?.(target, file.name)
                    }}
                  />
                ))}
            </div>
          )}
        </div>
      </div>
    )
  }

  // Mentor reply
  return (
    <div
      ref={(el) => {
        if (!msgRefs?.current) return
        if (el) msgRefs.current.set(m.id, el)
        else msgRefs.current.delete(m.id)
      }}
      data-role-bubble
      className={'moji-message-in group relative ' + (mind ? 'mb-1' : 'mb-4') + fadedCls}
    >
      <Parts parts={m.parts} prelude={prelude} onResumeNotice={onResumeNotice} streaming={streaming} />
      {m.delivery && <DeliveryBlock delivery={m.delivery} onOpenFile={onOpenFile} goalId={goalId} />}
      {m.usage && !mind && (
        <div className="mt-1">
          <UsageLine usage={m.usage} />
        </div>
      )}
      {!mind && (
        <div className="mt-1 flex justify-start opacity-0 transition group-hover:opacity-100">
          <MessageActions text={messageText} />
        </div>
      )}
    </div>
  )
})
/**
 * 'Ask' citation: shown above the user's bubble; clicking returns to the left document and
 * flashes the matching text. What the user sees is the cited content itself, not an opaque
 * coordinate.
 */
function QuoteChip({ quote }: { quote: MessageQuote }) {
  const [missed, setMissed] = useState(false)
  const excerpt = quote.text.length > 80 ? `${quote.text.slice(0, 80)}…` : quote.text
  const jump = () => {
    // The position travels along (start/end): when the same word appears several times, only the coordinates tell which spot the user selected
    if (focusQuote({ text: quote.text, start: quote.start, end: quote.end })) setMissed(false)
    else setMissed(true)
  }
  return (
    <div className="mb-1 flex justify-end">
      <button
        type="button"
        onClick={jump}
        title={t('Click to jump back to the document and highlight this passage')}
        onMouseDown={(e) => e.preventDefault()}
        className={`group/quote flex max-w-full items-start gap-1.5 rounded-none border px-2 py-1 text-left text-[12.5px] leading-snug transition ${
          missed
            ? 'border-warn/50 bg-warn/10 text-warn-deep'
            : 'border-seal/30 bg-seal/5 text-seal-deep hover:border-seal/55 hover:bg-seal/10'
        }`}
      >
        <Quote size={11} className="mt-[2px] shrink-0 opacity-70" />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 break-words">{excerpt}</span>
          <span className="mt-0.5 block text-[11px] opacity-70">
            {missed ? t('Cannot locate this passage right now (the view has changed or the content was edited)') : t('From the document · click to locate')}
          </span>
        </span>
      </button>
    </div>
  )
}

function MessageActions({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation()
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch (err) {
      console.warn('[MessageActions] Copy failed:', err)
    }
  }

  return (
    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
      <button
        type="button"
        title={copied ? t('Copied') : t('Copy content')}
        onClick={handleCopy}
        className={`flex h-6 items-center justify-center rounded px-1.5 transition text-ink-faint hover:bg-line/70 hover:text-ink cursor-pointer ${
          copied ? 'text-ok font-medium' : ''
        }`}
      >
        {copied ? (
          <span className="flex items-center gap-1 text-[11px] text-ok">
            <Check size={12} />
            <span>{t('Copied')}</span>
          </span>
        ) : (
          <Copy size={12} />
        )}
      </button>
      <MessageSpeakButton text={text} />
    </div>
  )
}
/**
 * Flatten one message's component sequence into rows: prompt injections first, then thinking,
 * tool calls, prompt modules and body, runtime notices each as its own item, in original order.
 * Grouping rules live in panel/partGroups (pinned by unit tests) — this layer only handles
 * 'how to draw'.
 *
 * No more group shell: each item folds on its own with its own thin divider; the user no longer
 * has to open a 'Thinking & tools · N steps' layer first to see inside.
 */
function Parts({
  parts,
  prelude,
  onResumeNotice,
  streaming = false,
}: {
  parts: AgentPart[]
  prelude?: InjectItem[]
  onResumeNotice?: () => void
  streaming?: boolean
}) {
  /**
   * Process items are no longer grouped: thinking, tool calls, prompt modules and the prompt
   * injection at turn start all lay out directly in original order. Each item is still its own
   * folded block, but the user need not open a group shell first.
   */
  const items = flattenParts(parts, prelude)
  return (
    <div className="flex flex-col gap-2">
      {items.map((part, i) =>
        part.type === 'inject' ? (
          <InjectBlock key={'inject-' + part.id} item={part} />
        ) : (
          <SinglePart key={i} part={part} onResumeNotice={onResumeNotice} streaming={streaming} />
        ),
      )}
    </div>
  )
}

function SinglePart({
  part,
  onResumeNotice,
  streaming = false,
}: {
  part: AgentPart
  onResumeNotice?: () => void
  streaming?: boolean
}) {
  if (part.type === 'text') return <TextBlock text={part.text} streaming={streaming} />
  if (part.type === 'notice') return <NoticeBlock level={part.level} text={part.text} onResume={onResumeNotice} />
  if (part.type === 'thinking') return <ThinkingBlock text={part.text} />
  if (part.type === 'tool') return <ToolCard part={part} />
  if (part.type === 'web') return <WebToolBlock call={part.call} />
  if (part.type === 'prompt-module') return <PromptModuleBlock part={part} />
  if (part.type === 'channel-message') return <ChannelMessageBlock part={part} />
  return null
}

/**
 * Thinking-process bubble (a nested item in the message stream, sometimes standalone).
 * **Shell-less**: no border or background; the expanded area and collapsed row are separated
 * only by indent and a faint gap. When collapsed it shows one preview line: **the last line of
 * the content**, not wrapping, scrolling right toward the latest text.
 *
 * Why not a static 'Thinking…' style label: model thinking can be quiet for ten-plus seconds; a
 * static label looks identical to a dead hang. A line of text continuously scrolling left makes
 * it obvious at a glance that 'it is still writing' — that is the whole point of this bubble.
 * Expanding shows the full body, and the preview collapses along with it (by then the whole
 * passage is visible); height transition see moji-fold, content mount timing see useFold, and a
 * 'Collapse' at the bottom folds it back in place once read.
 *
 * **Expanded body height cap** (user-set): a thinking passage can run to thousands of words;
 * laying it all out pushes the body below several screens — that block is at most a side note
 * for 'what it was thinking'. Past the cap it scrolls inside the frame, with a slimmer scrollbar
 * (moji-scroll-thin): the user must see 'there is more below', not assume this is the end. While
 * still writing during streaming, if the reader was already pinned to the bottom, keep following
 * (once scrolled up, do not snatch back — the same courtesy as the message list).
 */
function ThinkingBlock({ text }: { text?: string }) {
  const { open, shown, toggle } = useFold()
  const safeText = typeof text === 'string' ? text : ''
  const tail = useMemo(() => lastLineOf(safeText), [safeText])
  const bodyRef = useRef<HTMLDivElement | null>(null)
  /** Whether the reader is currently parked at the body bottom: on streaming continuation it decides whether to follow the scroll */
  const atBottomRef = useRef(true)
  /** Last rendered body: only when it **grew** does following make sense (expanding a historical thought must not jump to its end) */
  const prevText = useRef(safeText)

  useEffect(() => {
    const el = bodyRef.current
    const grew = safeText !== prevText.current
    prevText.current = safeText
    if (!el || !grew || !atBottomRef.current) return
    el.scrollTop = el.scrollHeight
  }, [safeText])

  return (
    <div>
      <button
        type="button"
        onClick={toggle}
        className="flex w-full items-center gap-1.5 py-0.5 text-left text-[12.5px] text-ink-faint transition hover:text-ink-soft"
      >
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <Brain size={12} className="shrink-0" />
        <span className="shrink-0">{t('Thinking')}</span>
        {!open && (
          <span className="flex min-w-0 flex-1 justify-end overflow-hidden">
            <span className="shrink-0 whitespace-nowrap opacity-75">{tail || '…'}</span>
          </span>
        )}
      </button>
      <div className={'moji-fold' + (open ? ' moji-fold-open' : '')}>
        <div>
          {shown && (
            <>
              <div
                ref={bodyRef}
                onScroll={(e) => {
                  const el = e.currentTarget
                  atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 24
                }}
                className="moji-scroll-thin max-h-[22rem] overflow-y-auto overscroll-contain whitespace-pre-wrap py-1 pr-1.5 text-[12.5px] leading-relaxed text-ink-soft"
              >
                {text}
              </div>
              <button
                type="button"
                onClick={toggle}
                className="text-[12px] text-ink-faint transition hover:text-ink-soft"
              >
                {t('Collapse')}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

/** Runtime notice: output truncated, steps exhausted, retrying, etc. — makes an 'abnormal stop' visible */
function NoticeBlock({
  level,
  text,
  onResume,
}: {
  level: 'warn' | 'info'
  text: string
  /** Provided and this one is the 'application exit interrupted' notice: a 'Resume' button at the restarts the unfinished loop in one click */
  onResume?: () => void
}) {
  const resumable = !!onResume && isInterruptedNotice(text)
  return (
    <div
      className={`flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12.5px] leading-relaxed ${
        level === 'warn' ? 'border-warn/45 bg-warn/10 text-warn-deep' : 'border-line bg-line/25 text-ink-soft'
      }`}
    >
      {/*
        mt-[4px]: aligns the icon with the **first line** of text — 12.5px leading-relaxed
        line height about 20px; the 12px icon needs 4px added top and bottom to sit on the
        same horizontal line.
      */}
      <AlertTriangle size={12} className="mt-[4px] shrink-0" />
      <span className="min-w-0 flex-1">{text}</span>
      {resumable && (
        <button
          type="button"
          onClick={onResume}
          title={t('Resume this turn from where it stopped')}
          className="ml-0.5 mt-[1px] shrink-0 rounded border border-warn/50 px-1.5 py-0.5 text-[11px] leading-none text-warn-deep transition hover:bg-warn/15"
        >
          {t('Resume')}
        </button>
      )}
    </div>
  )
}

/**
 * The 'new conversation' icon (NewChatIcon) moved to components/icons.tsx: the sidebar's new
 * learning goal and opening a local file are the same batch of hand-drawn icons, kept together
 * so the visual language lines up.
 */

/**
 * Workflow-instruction divider strip (lecture opening / exam writing / grading / compaction…).
 * The instruction body is not shown (that is an internal prompt, not something for the user);
 * only 'what happened here' is marked. The locate rail anchors on it, clicking jumps back.
 *
 * **Only workflow instructions draw this strip** (criterion see agent/messageKind): persona,
 * document format, skill library and prompt modules — those 'prompt injections' lay out one
 * by one in the reply and no longer crowd here. Previously they mixed together, and with several
 * injections in a row this line was squeezed out of bounds (the bug the user reported).
 *
 * **Adjacent divider strips merge into one**: workflows often fire back to back (exam writing →
 * grading); drawing each separately gives two tight horizontal lines separated by a gap one
 * text line high — repeating 'a mentor action happened here' in space. After merging, one line
 * strings together all action names, actions split by a thin vertical bar (not '·': action names
 * themselves may carry '·', e.g. 'mentor persona · standard mentor'). Each message still
 * registers its own DOM in msgRefs (this very divider strip): the rail's anchors are none lost.
 *
 * Layout **wraps**: when there are many actions (or a name is long), it wraps rather than
 * pushing the whole strip out of the container. A single name also has a cap and truncates
 * (full text kept in title) — when one name could fill a whole row, letting it own the row looks
 * better than squeezing the lines out on both sides.
 */
export function HiddenDivider({
  msgs,
  faded,
  flash,
  msgRefs,
}: {
  msgs: ConversationMessage[]
  faded: boolean
  flash: boolean
  msgRefs: React.RefObject<Map<string, HTMLDivElement>>
}) {
  /** Which workflow instruction is expanded (adjacent strips merged into one; expansion recorded per message) */
  const [openId, setOpenId] = useState<string | null>(null)
  const openMsg = msgs.find((m) => m.id === openId) ?? null
  return (
    <div
      ref={(el) => {
        for (const m of msgs) {
          if (el) msgRefs.current.set(m.id, el)
          else msgRefs.current.delete(m.id)
        }
      }}
      className={'mb-3 flex flex-col gap-1 rounded px-1 py-0.5 text-[11px] text-ink-faint' +
        (faded ? ' opacity-55' : '') +
        (flash ? ' moji-msg-flash' : '')}
    >
      <div className="flex items-start gap-2">
        {/* mt-[7px]: puts that horizontal line on the **vertical center** of this text row (11px font, line height about 16px) */}
        <span aria-hidden="true" className="mt-[7px] h-px min-w-4 flex-1 bg-line" />
        <span className="flex min-w-0 flex-wrap items-center justify-center gap-x-2 gap-y-1">
          {msgs.map((m, i) => {
            const label = t(m.mark ?? 'Tutor action')
            return (
              <span key={m.id} className="flex min-w-0 items-center gap-2">
                {i > 0 && <span aria-hidden="true" className="h-2.5 w-px shrink-0 bg-line-strong" />}
                <button
                  type="button"
                  onClick={() => setOpenId(openId === m.id ? null : m.id)}
                  title={t('Click to view this workflow\'s parameters and full instructions')}
                  className={`flex min-w-0 max-w-[16rem] items-center gap-1 truncate transition hover:text-ink-soft ${
                    openId === m.id ? 'text-ink' : ''
                  }`}
                >
                  {openId === m.id ? <ChevronDown size={12} className="shrink-0" /> : <ChevronRight size={12} className="shrink-0" />}
                  <span className="truncate">{label}</span>
                </button>
              </span>
            )
          })}
        </span>
        <span aria-hidden="true" className="mt-[7px] h-px min-w-4 flex-1 bg-line" />
      </div>
      {openMsg && <WorkflowDetail msg={openMsg} />}
    </div>
  )
}

/**
 * Expanded 'argument line + full instruction': the first line lists this workflow's startup
 * arguments (a small key = value snippet), the second line is the full instruction — text in
 * the instruction matching an argument is highlighted, so where the argument came from and
 * which sentence it landed in line up at a glance. A workflow with no arguments shows the
 * instruction line only.
 */
function WorkflowDetail({ msg }: { msg: ConversationMessage }) {
  const instruction = msg.parts
    .filter((p): p is Extract<AgentPart, { type: 'text' }> => p.type === 'text')
    .map((p) => p.text)
    .join('')
  const params = Object.entries(msg.wfParams ?? {})
  const segments = highlightParams(instruction, params)
  return (
    <div className="rounded border border-line bg-card/70 px-3 py-2">
      {params.length > 0 && (
        <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-ink-faint">{t('Parameters')}</span>
          {params.map(([key, value]) => (
            <span key={key} className="rounded bg-seal/10 px-1.5 py-[1px] text-seal-deep">
              {key} = {String(value)}
            </span>
          ))}
        </div>
      )}
      <div className="whitespace-pre-wrap break-words text-[11.5px] leading-relaxed text-ink-soft">
        {segments.map((seg, i) =>
          seg.hit ? (
            <mark key={i} className="rounded bg-seal/20 px-0.5 text-seal-deep">
              {seg.text}
            </mark>
          ) : (
            <span key={i}>{seg.text}</span>
          ),
        )}
      </div>
    </div>
  )
}

/** Highlight fragments in the instruction matching the argument value; too short a value (one or two characters) is not highlighted — otherwise it misfires everywhere */
function highlightParams(text: string, params: Array<[string, string | number]>): Array<{ text: string; hit: boolean }> {
  const values = params
    .map(([, v]) => String(v))
    .filter((v) => v.trim().length >= 2)
    .sort((a, b) => b.length - a.length)
  if (!values.length) return [{ text, hit: false }]
  const out: Array<{ text: string; hit: boolean }> = [{ text, hit: false }]
  for (const v of values) {
    for (let i = out.length - 1; i >= 0; i--) {
      const seg = out[i]
      if (seg.hit) continue
      const at = seg.text.indexOf(v)
      if (at < 0) continue
      const pieces = [
        { text: seg.text.slice(0, at), hit: false },
        { text: v, hit: true },
        { text: seg.text.slice(at + v.length), hit: false },
      ].filter((x) => x.text)
      out.splice(i, 1, ...pieces)
    }
  }
  return out
}

/**
 * Folded block for a dynamically injected prompt module (see learn/ai/promptModules), inside
 * the reply.
 *
 * It sits at the same layer as thinking and tool calls — a segment within the ongoing turn,
 * **does not split the turn**, and also lays out item by item in Parts: when folded one line
 * 'prompt module · interface operation · injected into context' (same chevron vocabulary as
 * thinking / tools), expanding shows the injected full text. Transparency is the foundation
 * of this mechanism: whatever was injected into the context, the user can open it and see at
 * any time.
 *
 * It **does not** draw its own bottom border: the whole process already lays out item by item,
 * rows separate only by the Parts spacing.
 */
function PromptModuleBlock({ part }: { part: Extract<AgentPart, { type: 'prompt-module' }> }) {
  const [open, setOpen] = useState(false)
  const title = t(promptModuleTitleOf(part.key) ?? part.key)
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={open ? t('Collapse module text') : t('Click to view the full injected prompt')}
        className="flex w-full items-center gap-1.5 text-left text-[12.5px] text-ink-faint transition hover:text-ink-soft"
      >
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <span className="shrink-0">{t('Prompt module · {0}', title)}</span>
        <span className="shrink-0 opacity-75">{t('injected into context')}</span>
      </button>
      {open && (
        /*
          The expanded body renders as Markdown: the injected module full text is itself written
          in Markdown (fences, lists, tables all present); a bare <pre> would only show the
          source — rendered is its true form in the context.
        */
        <div className="moji-in-soft moji-scroll-thin mt-1.5 max-h-80 overflow-auto rounded border border-line bg-card/70 p-2.5 text-left text-[11.5px] leading-relaxed text-ink-soft">
          <MarkdownView html={renderNote(part.text)} className="moji-agent-md moji-md-soft" />
        </div>
      )}
    </div>
  )
}

/**
 * Folded block for a **channel message** (boundary-jumping injection in the Work / Agent
 * channel, see learn/roleWork). Same look as PromptModuleBlock: when folded one line
 * 'channel message · id · injected into context', expanding shows the full text (a channel
 * message is body written for the role to read).
 */
function ChannelMessageBlock({ part }: { part: Extract<AgentPart, { type: 'channel-message' }> }) {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={open ? t('Collapse channel message') : t('Click to view the full channel message')}
        className="flex w-full items-center gap-1.5 text-left text-[12.5px] text-ink-faint transition hover:text-ink-soft"
      >
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <span className="shrink-0">{t('Channel message · {0}', part.channelId.slice(0, 8))}</span>
        <span className="shrink-0 opacity-75">{t('injected into context')}</span>
      </button>
      {open && (
        <div className="moji-in-soft moji-scroll-thin mt-1.5 max-h-80 overflow-auto rounded border border-line bg-card/70 p-2.5 text-left text-[11.5px] leading-relaxed text-ink-soft">
          <MarkdownView html={renderNote(part.text)} className="moji-agent-md moji-md-soft" />
        </div>
      )}
    </div>
  )
}

/**
 * Folded block for one **prompt injection** (persona / document format / skill library /
 * prompt module).
 *
 * Same look and same reasoning as PromptModuleBlock: when folded one line
 * 'mentor persona · ADHD mentor · injected into context', expanding shows the injected full
 * text. The only difference is the title source — the module block looks up the module table
 * for its title, here the hidden message's own mark is used directly (that sentence was meant
 * for people to read).
 *
 * It replaces the old divider strip: a divider said only 'mentor action', but these are not
 * actions at all — they are **prompts added to the context this turn**, same layer as thinking
 * and tool calls.
 * Transparency unchanged: whatever was injected into the context, the user can open and see
 * it anytime.
 */
export function InjectBlock({ item }: { item: InjectItem }) {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={open ? t('Collapse module text') : t('Click to view the full injected prompt')}
        className="flex w-full min-w-0 items-center gap-1.5 text-left text-[12.5px] text-ink-faint transition hover:text-ink-soft"
      >
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <span className="min-w-0 truncate" title={item.label}>
          {item.label}
        </span>
        <span className="shrink-0 opacity-75">{t('injected into context')}</span>
      </button>
      {open && (
        <div className="moji-in-soft moji-scroll-thin mt-1.5 max-h-80 overflow-auto rounded border border-line bg-card/70 p-2.5 text-left text-[11.5px] leading-relaxed text-ink-soft">
          <MarkdownView html={renderNote(item.text)} className="moji-agent-md moji-md-soft" />
        </div>
      )}
    </div>
  )
}

/**
 * 'Back to latest': it always sits in the floating side toolbar outside the message list's
 * right edge; clicking smoothly scrolls to the bottom and restores follow.
 *
 * Dark round button + down arrow: it is a 'move down' action; an arrow reads clearer than a
 * boomerang. When `unread > 0` a number badge sits on top — while scrolling up, the new
 * arrivals below must be visible. While already pinned to the bottom the button stays visible
 * but is disabled and greyed out; the badge appears only when truly away from the bottom.
 *
 * `variant='floating'` keeps the legacy standalone positioning API (still used by tests/callers);
 * `variant='capsule'` renders borderless inside the side toolbar's capsule.
 */
export function FollowLatestButton({
  onClick,
  unread = 0,
  disabled = false,
  className = '',
  variant = 'floating',
}: {
  onClick: () => void
  /** Count of messages below not yet read; 0 = no badge */
  unread?: number
  /** Already at the bottom: keep the button visible but non-interactive and greyed out */
  disabled?: boolean
  /** Locate and spacing (absolute / bottom / right composed by the caller) */
  className?: string
  variant?: 'floating' | 'capsule'
}) {
  const badge = unread > 99 ? '99+' : String(unread)
  const label = disabled
    ? t('Already at the latest message')
    : unread > 0
      ? t('Back to the latest message ({0} new)', unread)
      : t('Back to the latest message (resume auto-scroll)')
  return (
    <button
      type="button"
      data-follow-latest
      disabled={disabled}
      aria-disabled={disabled}
      onClick={disabled ? undefined : onClick}
      title={label}
      aria-label={label}
      className={
        (variant === 'capsule'
          ? 'moji-in-soft relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition ' +
            (disabled
              ? 'cursor-default bg-line/45 text-ink-faint '
              : 'bg-ink-strong text-paper shadow-none hover:bg-ink active:scale-95 ')
          : 'moji-in-soft absolute z-20 flex h-10 w-10 items-center justify-center rounded-full transition ' +
            (disabled
              ? 'cursor-default bg-line/45 text-ink-faint '
              : 'bg-ink-strong text-paper shadow-[0_8px_24px_rgba(31,27,23,0.28)] hover:bg-ink active:scale-95 ')) +
        className
      }
    >
      <svg
        viewBox="0 0 24 24"
        width="18"
        height="18"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M12 5v13" />
        <path d="m6.5 12.5 5.5 5.5 5.5-5.5" />
      </svg>
      {!disabled && unread > 0 ? (
        <span
          data-unread-badge
          className="absolute -top-2 left-1/2 min-w-[18px] -translate-x-1/2 rounded-full bg-teal-500 px-1 py-[1px] text-center text-[10px] font-semibold leading-[13px] text-white shadow-sm"
        >
          {badge}
        </span>
      ) : null}
    </button>
  )
}

/**
 * One citation chip (React side, the user message's tokenized product): the text of the #[{…}]
 * syntax renders here as a clickable citation; clicking opens the document / exam it points to
 * (the opener is registered by LearnWorkspace, see lib/docChip).
 */
function ChipView({ payload }: { payload: ChipPayload }) {
  return (
    <button
      type="button"
      className="moji-chip"
      title={chipToken(payload)}
      onClick={(e) => {
        e.stopPropagation()
        openChipRef(payload)
      }}
    >
      <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: chipSvg(payload.type) }} />
      <span className="moji-chip-label">{chipLabel(payload)}</span>
    </button>
  )
}

/** Message text → alternating text and chips: a parseable #[{…}] becomes one citation, the rest stays plain text */
function ChipText({ text }: { text: string }) {
  const segments = useMemo(() => splitChips(text), [text])
  return (
    <>
      {segments.map((seg, i) =>
        seg.kind === 'text' ? <span key={i}>{seg.text}</span> : <ChipView key={i} payload={seg.payload} />,
      )}
    </>
  )
}

/**
 * One standalone paragraph: memo-wrapped.
 *
 * Why a standalone memo:
 * During buffered segmented output, each additional segment does not re-reconcile or rerun
 * marked.parse on the already-rendered history paragraphs. The new paragraph mounts
 * independently with the moji-paragraph-in progressive animation.
 */
const ParagraphBlock = memo(function ParagraphBlock({
  rawText,
  animate = false,
}: {
  rawText: string
  animate?: boolean
}) {
  const html = useMemo(() => {
    // A bare URL gets wrapped into <a> by GFM, splitting the token across adjacent text nodes and leaving hydration unable to piece it together
    // (a link inside a citation hits this for sure): mask the token into a sentinel before render, restore after
    const { masked, tokens } = maskChipTokens(rawText)
    return restoreChipTokens(renderNote(masked), tokens)
  }, [rawText])

  return (
    <div className={animate ? 'moji-paragraph-in' : undefined}>
      <MarkdownView html={html} className="moji-agent-md" />
    </div>
  )
})

/**
 * Mentor body buffered segmented rendering:
 * split into independent paragraphs on line breaks (\n / \n\n) and Markdown block syntax. On
 * streaming output each accumulated segment renders one; paragraphs are independently memoed
 * through ParagraphBlock, appended new paragraphs never re-render already-rendered history, and
 * each paragraph carries the progressive animation (moji-paragraph-in) on first mount.
 */
function TextBlock({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const segments = useMemo(() => splitParagraphs(text, { streaming }), [text, streaming])

  return (
    <div className="flex flex-col gap-2">
      {segments.map((seg, idx) => (
        <ParagraphBlock key={idx} rawText={seg} animate={streaming} />
      ))}
    </div>
  )
}

export { QuoteChip, MessageActions, Parts, TextBlock, ParagraphBlock, ChipText }

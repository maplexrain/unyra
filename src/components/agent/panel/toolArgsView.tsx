/**
 * The two pure presentation concerns in a tool card: 'what the arguments look like' and 'how
 * the narration lays out'.
 *
 * Moved out of ToolCard.tsx (component stays there): both are independent of collapse state —
 * paramOf is a pure function, MetaLines is the layout of its narration line; splitting them
 * would only add a file nobody reads.
 *
 * eslint-disable-next-line react/only-export-components -- this fast-refresh warning is exactly
 * about the above: this file exports one pure function and one small presentational piece
 * together. Their only caller is ToolCard; splitting another file just to dodge this rule is
 * 'splitting for the sake of splitting' (see docs/refactor-plan.md section 2 item 3).
 */

import { useMemo } from 'react'
import type { AgentPart } from '../../../agent/types'
import { executeArgs, formatJs } from '../../../lib/toolView'
import MarkdownView from '../../MarkdownView'
import { renderNote } from '../../../lib/markdown'

/**
 * Tool-card arguments: execute shows that JS source; the rest (old tool names left over from
 * before the refactor) still show the argument JSON.
 *
 * execute's arguments are { description, body }: description already serves as the title;
 * repeating it in the body says the same sentence twice. What you actually want to see is the
 * body code — so only that is given here, laid out and colored.
 */
// eslint-disable-next-line react/only-export-components
export function paramOf(part: Extract<AgentPart, { type: 'tool' }>): { text: string; lang: string } | null {
  if (part.name === 'execute') {
    const text = formatJs(executeArgs(part.args).body)
    return text ? { text, lang: 'javascript' } : null
  }
  if (part.name === 'rexecute') {
    try {
      const parsed = JSON.parse(part.args) as Record<string, unknown>
      if (parsed && typeof parsed === 'object') {
        const pattern = parsed.pattern ?? parsed.search ?? parsed.find
        const replacement = parsed.replacement ?? parsed.replace ?? parsed.new
        if (typeof pattern === 'string') {
          const flags = typeof parsed.flags === 'string' ? parsed.flags : 'g'
          const rep = typeof replacement === 'string' ? replacement : ''
          return {
            text: `// 正则替换规则\ns/${pattern}/${rep}/${flags}`,
            lang: 'javascript',
          }
        }
        return { text: JSON.stringify(parsed, null, 2), lang: 'json' }
      }
    } catch {
      // Show as-is when arguments are invalid
    }
  }
  try {
    const parsed = JSON.parse(part.args) as Record<string, unknown>
    if (parsed && typeof parsed === 'object') {
      if (typeof parsed.content === 'string') return { text: parsed.content, lang: 'text' }
      return { text: JSON.stringify(parsed, null, 2), lang: 'json' }
    }
  } catch {
    // Show as-is when arguments are invalid
  }
  return part.args ? { text: part.args, lang: 'text' } : null
}

/**
 * The notes in the result 'about this call' (which apis were called, logs, which calls did not
 * take effect, etc.).
 *
 * Rendered through Markdown parsing instead of mimicking comments with double slashes; bold,
 * lists and other formats render gracefully. The expanded body uses moji-md-soft: the same
 * small dimmed text as the collapsed row — it is a side note, not the body.
 */
export function MetaLines({
  text,
  className = '',
  mdClassName = 'moji-md-soft',
}: {
  text: string
  className?: string
  /** Swap the markdown root class variant (moji-md-plain = color follows the outer layer, for tinted head lines) */
  mdClassName?: string
}) {
  const html = useMemo(() => renderNote(text), [text])
  return (
    <div className={'break-words text-[12px] leading-relaxed text-ink-soft ' + className}>
      <MarkdownView html={html} className={'moji-agent-md ' + mdClassName} />
    </div>
  )
}

/** Octagon-x stroke: 24×24, stroke in the lucide language — marker for 'which calls did not take effect' */
function OctagonX({ size = 13 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M7.86 2h8.28L22 7.86v8.28L16.14 22H7.86L2 16.14V7.86Z" />
      <path d="m15 9-6 6" />
      <path d="m9 9 6 6" />
    </svg>
  )
}

/** Wrench: same visual language as the collapse-title Wrench, marks 'this is the account of this call' */
function WrenchGlyph({ size = 13 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
    </svg>
  )
}

/**
 * Header for the call-level failure list (original text in sandbox/execute's failureHeader).
 * It starts with ⛔ — that is the anchor for the model; in the UI it is swapped for an SVG
 * octagon cross, and the text is tinted in warning color and weight.
 * Yellow background and frame retired: a side note should not outshine the body; 'did not
 * take effect' is conveyed by text color and weight.
 */
export function SoftLead({ text }: { text: string }) {
  const nl = text.indexOf('\n')
  const first = (nl < 0 ? text : text.slice(0, nl)).trim().replace(/^⛔\s*/, '')
  const rest = nl < 0 ? '' : text.slice(nl + 1).trim()
  return (
    <div className="mb-1.5">
      <div className="flex items-start gap-1.5">
        <span className="mt-[2px] shrink-0 text-warn">
          <OctagonX />
        </span>
        <MetaLines text={first} className="font-medium text-warn-deep" mdClassName="moji-md-plain" />
      </div>
      {rest && <MetaLines text={rest} className="mt-0.5" />}
    </div>
  )
}

/** Tail summary line's format (whatHappened in sandbox/execute): what was called, how many times, how many did not take effect */
const CALL_SUMMARY = /^本次调用：(.+?)（共 (\d+) 次(?:，其中 (\d+) 次没有生效)?）$/

/**
 * The trailing call tally: 'what was called, how many times, how many did not take effect' is
 * the tally this step most needs visible — parsed separately into one summary line, api names
 * and total count emphasized, ineffective count tinted warning; the remaining tail (logs,
 * attached-image notes) goes through MetaLines as before. If parsing fails (definition changed),
 * fall back wholesale to ordinary rendering.
 */
export function CallSummary({ text }: { text: string }) {
  const line = text.split('\n').find((l) => l.trim().startsWith('本次调用：'))
  const m = line ? CALL_SUMMARY.exec(line.trim()) : null
  if (!line || !m) return <MetaLines text={text} />
  const rest = text
    .split('\n')
    .filter((l) => l !== line)
    .join('\n')
    .trim()
  return (
    <div className="mt-1.5">
      {/* This line is the model-visible receipt's original wording (whatHappened output); rearrange as-is, do not translate */}
      <div className="flex items-center gap-1.5 text-[11.5px] leading-relaxed text-ink">
        <span className="shrink-0 text-ink-faint">
          <WrenchGlyph />
        </span>
        <span>
          本次调用：<span className="font-semibold">{m[1]}</span>
          {'（共 '}
          <span className="font-semibold tabular-nums">{m[2]}</span>
          {' 次'}
          {m[3] && (
            <>
              {'，其中 '}
              <span className="font-semibold text-warn-deep tabular-nums">{m[3]}</span>
              {' 次没有生效'}
            </>
          )}
          {'）'}
        </span>
      </div>
      {rest && <MetaLines text={rest} className="mt-0.5" />}
    </div>
  )
}

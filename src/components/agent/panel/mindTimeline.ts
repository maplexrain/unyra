/**
 * The mind timeline model: what the mind page shows, in what order, as what kind of block.
 *
 * Three kinds of entry share one time-ordered stream:
 * - `marks` — a run of adjacent workflow instructions (drawn as one thin divider);
 * - `row`   — one ordinary message of the conversation (user / role / peer), carrying the prompt
 *             injections collected before it as its prelude;
 * - `episode` — every message one work produced, **grouped** instead of laid out one row per
 *               message. That grouping is what stops the list from turning into a column of
 *               repeated 'Work · <same name>' labels while a work runs.
 *
 * Pure functions only: the caller passes messages and the display-only work messages, gets back
 * entries plus anything still waiting to be attached to a reply (a prompt injection with no answer
 * yet). No React, no store, no i18n at import time.
 */
import type { ConversationMessage } from '../../../agent/types'
import type { InjectItem } from './partGroups'
import type { WorkTimelineMessage } from './MessageList'
import { isPromptInject } from '../../../agent/messageKind'

export type MindSegment =
  | { kind: 'marks'; msgs: ConversationMessage[]; start: number }
  | { kind: 'row'; m: ConversationMessage; at: number; prelude?: InjectItem[] }

export interface MindRowEntry {
  kind: 'row'
  key: string
  ts: number
  seq: number
  seg: Extract<MindSegment, { kind: 'row' }>
}

export interface MindMarksEntry {
  kind: 'marks'
  key: string
  ts: number
  seq: number
  seg: Extract<MindSegment, { kind: 'marks' }>
}

export interface MindEpisodeEntry {
  kind: 'episode'
  key: string
  ts: number
  seq: number
  workId: string
  workName: string
  items: WorkTimelineMessage[]
}

export type MindEntry = MindRowEntry | MindMarksEntry | MindEpisodeEntry

/**
 * Injected prompt wrappers are prompt plumbing, not content. Their angle-bracket tags used to show
 * up verbatim in the list ('<referenced_user_messages>'), which reads like a broken render; the
 * tag tokens are dropped, the referenced content stays.
 */
export function tidyInjectText(text: string): string {
  return text.replace(/<\/?[a-z][a-z0-9_-]*>/gi, '').trim()
}

/** Hidden message → process row (label takes the mark, body takes the text that entered context) */
export function toInjectItem(m: ConversationMessage, label: string): InjectItem {
  const raw = m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n\n')
  return {
    type: 'inject',
    id: m.id,
    label: tidyInjectText(label) || label,
    text: tidyInjectText(raw),
  }
}

/**
 * Slice the message list into segments. The two kinds of hidden message go to different places:
 * workflow instructions become a divider (adjacent ones merge), prompt injections are collected
 * and handed to the reply that follows them.
 */
export function toSegments(
  messages: ConversationMessage[],
  labelOf: (raw: string) => string,
): { segments: MindSegment[]; pending: InjectItem[] } {
  const segments: MindSegment[] = []
  let pending: InjectItem[] = []
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]
    if (m.hidden) {
      if (isPromptInject(m)) {
        pending.push(toInjectItem(m, labelOf(m.mark ?? 'Prompt injection')))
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
 * Build the time-ordered entry stream.
 *
 * Work messages are grouped into episodes **after** sorting by their own timestamp, and only
 * adjacent runs of the same work merge: a work that answers at 10:00 and again at 10:20 with the
 * role speaking in between is two blocks, because the conversation really did interleave. `order`
 * is the tie-breaker inside the same second only — it never rewrites the timeline.
 */
export function buildMindEntries({
  messages,
  workMessages = [],
  mind = false,
  labelOf,
}: {
  messages: ConversationMessage[]
  workMessages?: WorkTimelineMessage[]
  mind?: boolean
  labelOf: (raw: string) => string
}): { entries: MindEntry[]; pending: InjectItem[] } {
  const { segments, pending } = toSegments(messages, labelOf)
  if (!mind) {
    return {
      entries: segments.map((seg, index) => {
        const ts = (seg.kind === 'marks' ? seg.msgs[0]?.ts : seg.m.ts) ?? 0
        if (seg.kind === 'marks') {
          return { kind: 'marks', key: 'marks:' + seg.msgs[0].id, ts, seq: index, seg }
        }
        return { kind: 'row', key: 'row:' + seg.m.id, ts, seq: index, seg }
      }),
      pending,
    }
  }

  const workRows = workMessages.filter(({ m }) => !m.hidden)
  const sortedWork = [...workRows].sort((a, b) => a.ts - b.ts || a.order - b.order)

  /*
   * Merge first, group second. Grouping the work items among themselves would glue a work's 10:00
   * and 10:20 steps together even when the role spoke at 10:10 — the list would then claim a
   * conversation that never happened. Coalescing **after** the merge keeps an episode to a real,
   * uninterrupted stretch of one work talking.
   */
  type Slot = { ts: number; seq: number; seg?: MindSegment; work?: WorkTimelineMessage }
  const slots: Slot[] = []
  segments.forEach((seg, index) => {
    const ts = (seg.kind === 'marks' ? seg.msgs[0]?.ts : seg.m.ts) ?? 0
    slots.push({ ts, seq: index, seg })
  })
  sortedWork.forEach((item, index) => {
    slots.push({ ts: item.ts, seq: segments.length + index, work: item })
  })
  slots.sort((a, b) => a.ts - b.ts || a.seq - b.seq)

  const entries: MindEntry[] = []
  let current: MindEpisodeEntry | null = null
  for (const slot of slots) {
    if (slot.work) {
      const item = slot.work
      if (current && current.workId === item.workId) {
        current.items.push(item)
        continue
      }
      current = {
        kind: 'episode',
        key: 'episode:' + item.workId + ':' + item.m.id,
        ts: item.ts,
        seq: slot.seq,
        workId: item.workId,
        workName: item.workName,
        items: [item],
      }
      entries.push(current)
      continue
    }
    current = null
    const seg = slot.seg as MindSegment
    if (seg.kind === 'marks') {
      entries.push({ kind: 'marks', key: 'marks:' + seg.msgs[0].id, ts: slot.ts, seq: slot.seq, seg })
    } else {
      entries.push({ kind: 'row', key: 'row:' + seg.m.id, ts: slot.ts, seq: slot.seq, seg })
    }
  }
  return { entries, pending }
}
/**
 * This file owns all pure logic for 'saved conversation -> model chat history': the
 * character budget sent to the model (MAX_HISTORY_CHARS), byte-faithful restoration
 * (toChatHistory), cleanup of incomplete tool calls (dropOrphans), dropping from the
 * oldest turn when over budget (withinBudget), and hidden context assembly
 * (withContext).
 *
 * Split out of learn/useAgent (see docs/refactor-plan.md 3.8); no React dependency,
 * testable on its own.
 */

import {
  MAX_TOOL_IMAGES,
  TOOL_IMAGE_NOTE,
  type AgentPart,
  type ContextSummary,
  type ConversationMessage,
  type MessageImage,
} from '../../agent/types'
import type { ChatMessage, ServerToolStep } from '../../ai/types'
import { budgetChars, imagePart, textPart } from '../../ai/content'
import { attachmentMetaBlock, fileBlock } from '../attachments'
import { isTempAttachmentPath } from '../../agent/attachmentMeta'
import { summaryBlock } from '../compact'
import { channelTextOf } from '../roleWork/channels'

/**
 * History budget sent to the model (character count). Not 'latest N messages' —
 * trimming by count makes the prefix change every turn: once any turn exceeds N,
 * every later request's head shifts forward one slot, and the server-side prefix
 * cache (OpenAI / DeepSeek / Anthropic all match by prefix) **misses wholesale**, and
 * every turn pays full recompute. Trimming by character budget, most sessions never
 * trigger it, and once triggered it stays at a stable starting point.
 *
 * 200K characters ≈ the order of a 100K-token single-turn ceiling, enough for an
 * ordinary session for a long while; over it, whole turns are dropped starting from
 * the oldest.
 */
const MAX_HISTORY_CHARS = 200_000

/**
 * Restore the saved conversation into the model's chat history.
 *
 * The key is **faithfulness**: tool calls are restored verbatim as
 * assistant.tool_calls and paired tool messages, not folded into a 'I used tools: …'
 * sentence. Folded history differs from what was actually sent last turn; the server
 * prefix cache invalidates wholesale from the first mismatch — and the Agent calls
 * tools to read notes every turn, so folding turns the whole conversation into a
 * cache blind spot.
 *
 * Exported so the verification script can directly check whether this restoration is
 * byte-stable (the only criterion for prefix cache hits).
 *
 * images is a 'image id -> base64' table (see learn/images's loadImagesFor): image
 * bytes do not enter chat.json, they are stitched back into content fragments here by
 * reference only. Unavailable ones are sent as plain text — one fewer image is far
 * better than failing the whole request.
 */
export function toChatHistory(
  messages: ConversationMessage[],
  images?: Map<string, { mime: string; data: string }>,
  /**
   * Two extra inputs:
   * - files: attachment uuid -> body (text-attachment content lives in the asset
   *   library, see learn/attachments);
   * - summary: the compaction result (see learn/compact).
   * Made into one options object rather than a third/fourth positional parameter: this
   * layer already has two optional params; adding positional ones makes the call site
   * unable to tell which is which.
   */
  opts?: {
    files?: Map<string, string>
    summary?: ContextSummary
    /**
     * Role-layer only: user messages carry attachment metadata only; image bytes and
     * file bodies are not hung on the request. Work takes the original message
     * reference to read actual content; the role can only learn content by handing the
     * message to work.
     */
    omitUserAttachments?: boolean
  },
): ChatMessage[] {
  /*
   * Compacted history: **no retired message is sent**, the summary attaches to the
   * front as the first user message (the caller stitches the system prompt before it —
   * this is the 'summary does not touch the system prompt' convention, see
   * learn/compact). The only criterion is m.retired: there is no longer a 'compacted
   * up to which entry' dividing line; compaction is 'compact all + summary'.
   */
  const out: ChatMessage[] = []
  if (opts?.summary) out.push({ role: 'user', content: summaryBlock(opts.summary) })
  for (const m of messages) {
    if (m.retired) continue
    if (m.role === 'user') {
      const text = m.parts.filter((p) => p.type === 'text').map((p) => p.text).join('')
      const allImages = m.images ?? []
      const allFiles = m.files ?? []
      // Temp-directory attachments carry a `path` alias: their bytes / text are NOT mounted into
      // model context even for the work layer — the agent calls api.files.read / api.see on demand.
      const mountedImages = allImages.filter((img) => !img.path)
      const tempImages = allImages.filter((img) => Boolean(img.path))
      const tempFiles = allFiles.filter((f) => isTempAttachmentPath(f.path))
      const legacyFiles = allFiles.filter((f) => !isTempAttachmentPath(f.path))
      const pics = opts?.omitUserAttachments
        ? []
        : mountedImages
            .map((img) => images?.get(img.id))
            .filter((p): p is { mime: string; data: string } => !!p)
      // Attachment metadata attaches after the user sentence, before the location note.
      const attachParts: string[] = []
      if (opts?.omitUserAttachments) {
        const meta = attachmentMetaBlock(allImages, allFiles, {
          totalFiles: allFiles.length,
          mode: 'role',
          ...(m.channel?.envelopeId ? { messageId: m.channel.envelopeId } : {}),
        })
        if (meta) attachParts.push(meta)
      } else {
        if (tempImages.length || tempFiles.length) {
          const meta = attachmentMetaBlock(tempImages, tempFiles, { mode: 'work' })
          if (meta) attachParts.push(meta)
        }
        if (legacyFiles.length) attachParts.push(fileBlock(legacyFiles, opts?.files ?? new Map()))
      }
      const stamped = m.channel ? channelTextOf(m.channel, text) : text
      const body = withContext([stamped, ...attachParts].filter(Boolean).join('\n\n'), m.context)
      // Fragment order: text first, image after. Once order is fixed it cannot change again — history must stay byte-stable
      out.push({
        role: 'user',
        content: pics.length ? [textPart(body), ...pics.map((p) => imagePart(p.mime, p.data))] : body,
      })
      continue
    }
    /**
     * Restore one reply into a structure **identical to what was actually sent
     * online** — 'identical' must be precise to **every hop**: runtime pushes hop by
     * hop in the loop (one assistant, content and tool_calls coexisting, followed by
     * that hop's tool messages and attached images, see agent/runtime's
     * messages.push), and the next-hop request sends out together the messages from
     * previous hops. History must therefore be cut at hop boundaries (hop fragments:
     * runtime sends, applyEvent records) and replayed hop by hop — folding the whole
     * turn into one assistant message mismatches what was sent from the second hop on,
     * and the server prefix cache invalidates wholesale. Both lessons in this file
     * come from here: splitting text into a standalone assistant message (single-hop
     * structure mismatches what was sent), ignoring hop boundaries (multi-hop turn
     * folded), all are prime causes of low cache hit rate.
     *
     * Legacy data without a hop marker falls back to 'whole turn one segment'
     * restoration: it only affects the restoration shape after a restart — after
     * restart the server cache has already expired, so it causes no damage.
     */
    for (const seg of hopSegments(m.parts)) {
      const text = seg.filter((p) => p.type === 'text').map((p) => p.text).join('')
      const calls = seg.filter((p): p is Extract<AgentPart, { type: 'tool' }> => p.type === 'tool')
      const webs = seg.filter((p): p is Extract<AgentPart, { type: 'web' }> => p.type === 'web')
      /**
       * This hop's reasoning verbatim: the reasoning-model return contract
       * (GLM/DeepSeek V4 return 400 directly without it). Deltas are merged in
       * arrival order, byte-identical to the result.reasoning pushed by
       * agent/runtime; key order (after content, before tool_calls) must match too —
       * the server prefix cache recognizes exactly these bytes.
       */
      const thinking = seg.filter((p) => p.type === 'thinking').map((p) => p.text).join('')
      if (text || calls.length || webs.length) {
        out.push({
          role: 'assistant',
          content: text || null,
          ...(thinking ? { reasoning_content: thinking } : {}),
          ...(webs.length ? { server_tool_calls: serverStepsOf(webs) } : {}),
          ...(calls.length
            ? {
                tool_calls: calls.map((t) => ({
                  id: t.id,
                  type: 'function' as const,
                  function: { name: t.name, arguments: t.args },
                })),
              }
            : {}),
        })
        if (calls.length) {
          for (const t of calls) out.push({ role: 'tool', tool_call_id: t.id, content: t.result })
          /**
           * Tool-attached image (the one the Agent attached when viewing an image):
           * restored as **one user message** after the tool result.
           *
           * This must be byte-identical to the one actually sent by agent/runtime —
           * any difference in note text, dedup, count cap, or order, the next turn's
           * history mismatches last turn starting here, and the server prefix cache
           * invalidates wholesale (see TOOL_IMAGE_NOTE's note). This logic and the one
           * in runtime are a **mirror**: change one and change the other.
           */
          const shots: MessageImage[] = []
          const seenShot = new Set<string>()
          for (const t of calls) {
            for (const img of t.images ?? []) {
              if (seenShot.has(img.id) || shots.length >= MAX_TOOL_IMAGES) continue
              seenShot.add(img.id)
              shots.push(img)
            }
          }
          const shotParts = []
          for (const img of shots) {
            const data = images?.get(img.id)
            if (data) shotParts.push(imagePart(data.mime, data.data))
          }
          if (shotParts.length) {
            out.push({ role: 'user', content: [textPart(TOOL_IMAGE_NOTE), ...shotParts] })
          }
        }
      } else {
        // A whole hop with neither body nor call (thinking only, or outright empty): place a placeholder, consistent with existing behavior
        out.push({ role: 'assistant', content: '(handled)', ...(thinking ? { reasoning_content: thinking } : {}) })
      }
      /**
       * Dynamically injected prompt module (learn/ai/prompt-modules): it happens at
       * the hop boundary — what was sent online is 'this hop's message + one module
       * **assistant** message' (the module is a 'how to do it' declaration, on the
       * assistant side, see agent/runtime's intervention channel), so on restoration it
       * is re-sent at its position in the fragment, keeping role identical to what was
       * sent. Byte-mirror discipline is the same as the image message above: one
       * character off and the prefix cache invalidates wholesale from here.
       */
      for (const p of seg) {
        if (p.type === 'prompt-module') {
          // The sent side (agent/runtime's pushInjection) has a degradation rule: the entry before an assistant injection
          // when not user, degrades to user (DeepSeek strictly requires the entry before assistant to be user).
          // On restoration, judge the tail of out by the same rule, guaranteeing a byte mirror.
          const prev = out[out.length - 1]
          const role = prev && prev.role === 'user' ? 'assistant' : 'user'
          out.push({ role, content: p.text })
        }
        /**
         * Channel message (role-work's Work / Agent channel): the sent side pushes
         * as user role (pushInjection never degrades user), restoration is likewise
         * always user — byte mirror.
         */
        if (p.type === 'channel-message') {
          out.push({ role: 'user', content: p.text })
        }
      }
    }
  }
  return withinBudget(dropOrphans(out))
}

/**
 * Slice one reply's parts at hop boundaries into segments, each matching one
 * assistant message actually sent by runtime. In-segment order is event order:
 * reasoning/body fragments, several tool calls; the 'hop' marker itself enters no
 * segment. Consecutive markers (should not appear, defensive) count as one boundary,
 * producing no empty segment.
 */
function hopSegments(parts: AgentPart[]): AgentPart[][] {
  const segs: AgentPart[][] = [[]]
  for (const p of parts) {
    if (p.type === 'hop') {
      if (segs[segs.length - 1].length) segs.push([])
      continue
    }
    segs[segs.length - 1].push(p)
  }
  return segs
}

/**
 * Restore the UI web fragment into the server-side `server_tool_calls` step
 * structure. Multiple calls in the same step are merged in occurrence order;
 * `reasoning` is the reasoning verbatim the server gave this step and must not be
 * lost on return — signature together with it decides whether the webpage read last
 * turn is still in context.
 */
function serverStepsOf(webs: Array<Extract<AgentPart, { type: 'web' }>>): ServerToolStep[] {
  const steps = new Map<number, ServerToolStep>()
  for (const w of webs) {
    const step = steps.get(w.step) ?? {
      index: w.step,
      ...(w.reasoning !== undefined ? { reasoningContent: w.reasoning } : {}),
      calls: [],
    }
    step.calls.push(w.call)
    steps.set(w.step, step)
  }
  return [...steps.values()].sort((a, b) => a.index - b.index)
}

/**
 * Remove tool calls/returns that cannot pair up.
 *
 * Both kinds of incompleteness make the server error outright: only tool_calls with
 * no return (last turn errored or was interrupted), or only a tool message with no
 * matching call (legacy data). Better to restore one fewer segment than let the request
 * fail to send.
 */
function dropOrphans(history: ChatMessage[]): ChatMessage[] {
  const called = new Set<string>()
  const answered = new Set<string>()
  for (const m of history) {
    for (const c of m.tool_calls ?? []) called.add(c.id)
    if (m.role === 'tool' && m.tool_call_id) answered.add(m.tool_call_id)
  }
  const out: ChatMessage[] = []
  for (const m of history) {
    if (m.role === 'tool') {
      if (m.tool_call_id && called.has(m.tool_call_id)) out.push(m)
      continue
    }
    if (!m.tool_calls) {
      out.push(m)
      continue
    }
    const paired = m.tool_calls.filter((c) => answered.has(c.id))
    if (!paired.length) {
      // All calls dropped: this assistant leaves only body (reasoning verbatim still attached as before)
      out.push({
        role: 'assistant',
        content: m.content,
        ...(m.reasoning_content !== undefined ? { reasoning_content: m.reasoning_content } : {}),
        ...(m.server_tool_calls?.length ? { server_tool_calls: m.server_tool_calls } : {}),
      })
      continue
    }
    out.push({ ...m, tool_calls: paired })
  }
  return out
}

/**
 * When over budget, drop from the oldest turn until it fits.
 * Dropping does not break the prefix — the retained segment is still byte-identical
 * next turn.
 */
function withinBudget(history: ChatMessage[]): ChatMessage[] {
  // Images count by base64 length: one image often weighs more than a whole text passage; dropping it first is the trade that pays off
  // Images are weighted by count, not base64 length — otherwise one large image could push out the whole history (including this question)
  // The signature inside server_tool_calls also occupies real context, counted by JSON length
  const size = (m: ChatMessage) =>
    budgetChars(m.content) + (m.server_tool_calls ? JSON.stringify(m.server_tool_calls).length : 0)
  let chars = history.reduce((sum, m) => sum + size(m), 0)
  let start = 0
  while (start < history.length && chars > MAX_HISTORY_CHARS) {
    chars -= size(history[start])
    start++
    // The starting point must fall at a turn boundary, otherwise a tool return and its call are split apart
    while (start < history.length && history[start].role === 'tool') {
      chars -= size(history[start])
      start++
    }
  }
  return start ? history.slice(start) : history
}

/** Merge attached context into the user message: the model can read the location note, while the UI still shows body only */
function withContext(text: string, context?: string): string {
  return context?.trim() ? `${text}\n\n${context.trim()}` : text
}

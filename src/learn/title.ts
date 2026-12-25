import { AiRequestError, chatCompleteWith } from '../ai/client'
import { activeLabel, hasApiKey, loadAiSettings, resolveGlobal } from '../ai/settings'
import type { Conversation } from '../agent/types'

/**
 * Conversation naming: what a conversation is called — the model reads **the first
 * message** and makes a short title.
 *
 * Why not let the user fill it in: most people do not, so the conversation list fills
 * with 'Conversation 1, Conversation 2' — effectively no list at all. And 'what this
 * conversation is about' is already stated in the first message.
 *
 * This request is deliberately very narrow: **system prompt + first user message**, no
 * tools, no history, no goal context, no profile. Two reasons:
 * 1. Naming only needs that one message. Passing the whole context means paying a full
 *    turn's input for ten characters;
 * 2. It runs **outside** the user's turn (does not block the answer); the cleaner the
 *    context, the less it is disturbed.
 */

/** Hard cap on conversation title (character count, by Unicode code points) */
export const TITLE_MAX_CHARS = 30
/** Hard cap on goal title: slightly wider than the conversation title — the goal name must say what it is about, but no longer */
export const GOAL_TITLE_MAX_CHARS = 40

/** Max length of the first message sent in: naming need not read the whole body, and an overlong first message (pasted a big chunk of material) would be expensive */
const SOURCE_MAX_CHARS = 2000

const TITLE_SYSTEM = [
  'You title a conversation so the user can recognize it in the conversation list.',
  '',
  'Output only the title itself:',
  '- No quotes, book-title marks, or periods; no prefix like "Title:"; no explanation.',
  '- No more than 30 characters in total (30 Chinese characters, or 30 English letters / about 6 words).',
  '- Write a noun phrase naming "what is being discussed" — not a sentence or greeting.',
  '- Use the same language as the user\'s message.',
].join('\n')

const GOAL_TITLE_SYSTEM = [
  'You title a learning / work goal so the user can recognize it in the goal list.',
  '',
  'Output only the title itself:',
  '- No quotes, book-title marks, or periods; no prefix like "Title:"; no explanation.',
  '- No more than 40 characters in total (40 Chinese characters, or 40 English letters / about 8 words).',
  '- Keep it as short as possible: prefer 6–16 characters, written as a noun phrase naming "what to do / what is being studied".',
  '- Do not copy a whole instruction sentence; no spoken prefixes like "help me", "please", or "I want to".',
  '- Use the same language as the user\'s message.',
].join('\n')

/** Things to strip from both ends of a title: quotes, book marks, parentheses, prefixes */
const WRAP_PAIRS: Array<[string, string]> = [
  ['「', '」'],
  ['『', '』'],
  ['《', '》'],
  ['（', '）'],
  ['(', ')'],
  ['"', '"'],
  ["'", "'"],
  ['“', '”'],
  ['‘', '’'],
  ['[', ']'],
]
/** Punctuation on the title tail: a title is not a sentence; periods and question marks should be removed */
const TAIL_PUNCT = /[。．.！!？?；;，,、：:~～\-—\s]+$/

/**
 * Tidy what the model emits into a title: keep only the first line, strip quotes and
 * trailing punctuation, cut to 30 characters.
 *
 * Why cut again ourselves: the prompt only 'asks'; the model occasionally writes a full
 * sentence ('the user wants to understand the definition of a derivative') or even
 * carries a pair of quotes. **The cap is a hard requirement**; we cannot rely on it
 * obeying every time.
 */
export function cleanTitle(raw: string, max = TITLE_MAX_CHARS): string {
  let text = (raw.split('\n').find((l) => l.trim()) ?? '').trim()
  // Prefixes such as 'Title: xxx'
  text = text.replace(/^(?:title)\s*[::]\s*/i, '').trim()
  let changed = true
  while (changed && text.length > 1) {
    changed = false
    for (const [open, close] of WRAP_PAIRS) {
      if (text.startsWith(open) && text.endsWith(close) && text.length > open.length + close.length) {
        text = text.slice(open.length, text.length - close.length).trim()
        changed = true
      }
    }
  }
  text = text.replace(/\s+/g, ' ').replace(TAIL_PUNCT, '').trim()
  return clampChars(text, max)
}

/** Accumulate verbatim until under max characters (for...of walks Unicode code points, so an emoji is not cut in half) */
function clampChars(text: string, max: number): string {
  let out = ''
  let n = 0
  for (const ch of text) {
    if (n >= max) break
    out += ch
    n++
  }
  return out.replace(TAIL_PUNCT, '').trim()
}

/** Body of the first user-visible user message (skip hidden messages such as workflow instructions, auto-lesson kickoff) */
export function firstUserMessageText(conv: Conversation): string {
  for (const m of conv.messages) {
    if (m.role !== 'user' || m.hidden) continue
    const text = m.parts
      .filter((p) => p.type === 'text')
      .map((p) => p.text)
      .join(' ')
      .trim()
    if (text) return text.slice(0, SOURCE_MAX_CHARS)
  }
  return ''
}

/**
 * Which message to name from: **the first user-visible user message**.
 *
 * Skip hidden messages (workflow instructions, auto-lesson kickoff): those are
 * internal instructions we wrote for the model, not what the user said; naming from
 * them yields information-free titles like 'learning outline'. When there is not yet
 * one user message, fall back to the **goal question** — the turn that creates a new
 * goal is this case (the first is a hidden outline instruction), and the goal question
 * is the user's own words.
 */
export function namingSource(conv: Conversation, goalQuestion: string): string {
  return firstUserMessageText(conv) || goalQuestion.trim().slice(0, SOURCE_MAX_CHARS)
}

/**
 * Make a title. **Pass only the system prompt + that one message** (see the file
 * header note).
 *
 * Any failure is thrown out; the caller decides what to do (current approach: fail
 * silently, the UI falls back to 'Conversation N', retry next turn) — a naming failure
 * must not interrupt any real conversation.
 */
async function generateShortTitle(opts: {
  text: string
  system: string
  maxChars: number
  signal?: AbortSignal
}): Promise<string> {
  const settings = loadAiSettings()
  if (!hasApiKey(settings)) {
    throw new AiRequestError(`No API key configured for "${activeLabel(settings)}"; add it in Settings`)
  }
  const { provider, model } = resolveGlobal(settings)
  const raw = await chatCompleteWith(provider, model, {
    messages: [
      { role: 'system', content: opts.system },
      { role: 'user', content: opts.text },
    ],
    /*
     * Naming needs no reasoning: a low tier suffices. But the output budget **must
     * not** be too tight — a reasoning model's thinking tokens and body tokens count
     * against the same max_tokens; previously giving only 40 burned the budget on
     * thinking, leaving no body token at all, so every naming call 'succeeded with an
     * empty string' and a title could never be produced. 512 is enough: 30/40 words
     * leaves ample room, and the reasoning model has thinking to spend (the extra steps
     * are immaterial).
     */
    reasoningEffort: 'low',
    maxTokens: 512,
    /*
     * Do not pass temperature: naming does not seek creativity, the default
     * temperature is fine; and many OpenAI-compatible gateways respond to a reasoning
     * request that carries temperature with a direct 400 — one fewer field means one
     * fewer way naming can fail.
     */
    signal: opts.signal,
    purpose: 'title',
  })
  const title = cleanTitle(raw, opts.maxChars)
  if (!title) throw new AiRequestError('The AI could not generate a title')
  return title
}

export async function generateConversationTitle(opts: {
  text: string
  signal?: AbortSignal
}): Promise<string> {
  return generateShortTitle({
    text: opts.text,
    system: TITLE_SYSTEM,
    maxChars: TITLE_MAX_CHARS,
    ...(opts.signal ? { signal: opts.signal } : {}),
  })
}

/** Use the user's first message to give the 'current goal' a short title under 40 characters */
export async function generateGoalTitle(opts: {
  text: string
  signal?: AbortSignal
}): Promise<string> {
  return generateShortTitle({
    text: opts.text,
    system: GOAL_TITLE_SYSTEM,
    maxChars: GOAL_TITLE_MAX_CHARS,
    ...(opts.signal ? { signal: opts.signal } : {}),
  })
}

import type { ConversationMessage } from './types'
import { t } from '../i18n'

/**
 * Document format strategy: three modes for "how to lay out, what to write with" the
 * teaching document.
 *
 * **Same mechanism as the tutor persona** (see the note at the top of agent/persona): it does
 * not enter the system prompt; it enters context as one hidden user message. The reason is
 * the same as for the persona:
 *
 * 1. **Prefix cache**: the system prompt is the segment at the very front of context.
 *    Writing the format in means every format switch differs from the first token,
 *    invalidating the whole server cache — yet the format is precisely something switched
 *    mid-chat (this piece wants plain Markdown, the next a richly laid-out handout).
 * 2. **No history resend**: when the format changes, just add one line at the switch moment
 *    "from now on use this format"; no prior conversation needs retelling.
 *
 * The fixed typography guide in the system prompt (SHARED_TYPOGRAPHY_GUIDE, wrapped into
 * `<content_layout>` at runtime) is fixed and immutable — so the "plain Markdown / plain
 * HTML" override states especially rely on the instructions here bending the rule back in
 * context: the instruction explicitly states "override the system prompt's typography
 * guide".
 *
 * The cost is the same as for the persona: "when to add this line" needs a rule (see
 * needsDocFormatAnnounce) — once per conversation, and re-added after compaction.
 */

/** Format id. Built-in hybrid | markdown | html; custom extensions supported */
export type DocFormatId = string

export interface DocFormat {
  id: DocFormatId
  /** Name in the list: hybrid (Markdown-first) / plain Markdown / plain HTML */
  label: string
  /** Short name: for button hints and tight spaces */
  short: string
  /** One-line description (subtitle in the secondary menu) */
  desc: string
  /** The whole instruction segment entering context (self-contained: the model sees no other explanation) */
  instruction: string
  /** Whether it is a user-defined format strategy */
  isCustom?: boolean
}

/**
 * Hybrid (default/recommended): Markdown-first, HTML only as supplement — **anything
 * Markdown can do stays Markdown**; HTML is reserved for interaction and complex structure
 * (two-column comparison, callout box, timeline, chart container).
 *
 * It still needs its own instruction text (not "no injection by default"): when the user
 * switches back from another format, a new instruction must bend the rule back to the
 * default, otherwise the last effective requirement in context is still the old format's.
 */
const HYBRID = [
  '[Document format · Hybrid (Markdown-first)]',
  'From now on, write teaching documents in "hybrid" format (the default/recommended strategy): anything Markdown can do uses Markdown; HTML is only supplemental —',
  '- Headings, paragraphs, lists, emphasis, tables, quotes, code blocks: all expressed in standard Markdown syntax; math formulas still use LaTeX ($…$ / $$…$$);',
  '- HTML + Tailwind is only for things Markdown cannot do: interactions (buttons, collapsibles) and complex structures (two-column comparisons, callouts, timelines, chart containers);',
  '- When using HTML, follow the body typography spec (em font sizes, theme tokens, width limits) in the typography guide; structured visuals use ```component fences from the component catalog (`api.design.component.list/get`).',
].join('\n')

/**
 * Plain Markdown: the whole piece uses only standard Markdown syntax (including LaTeX and
 * ```plot), no HTML element written.
 *
 * The instruction must explicitly declare "override the system prompt" — otherwise the
 * model sees opposite requirements on both sides and compromises into half-cooked prose
 * (half HTML, half Markdown). "Mainstream editor compatibility" is a hard requirement of
 * this tier: besides this app's renderer, the written body must still render verbatim in
 * places like Obsidian / Typora / GitHub.
 */
const MARKDOWN = [
  '[Document format · Plain Markdown]',
  'From now on, write teaching documents using standard Markdown only — this strategy overrides the typography guide in the system prompt: write no HTML elements at all (no tags, Tailwind classes, inline styles, inline SVG, or animations):',
  '- Headings #/##/###, emphasis (double asterisks), lists -, quotes >, Markdown tables, fenced code blocks;',
  '- Math formulas use LaTeX ($…$ / $$…$$); diagrams use Markdown-ecosystem forms such as ```plot;',
  '- Compatibility first: use only standard syntax recognized by mainstream Markdown editors (Obsidian / Typora / GitHub, etc.) — no dialect extensions;',
  '- When visual hierarchy is needed, use Markdown structure itself (blockquotes, horizontal rules, nested lists);',
  '- Partial edits to existing documents keep their current style; only new documents or full rewrites follow this strategy entirely.',
].join('\n')

/**
 * Plain HTML: the whole piece expressed in HTML (this project's previous default layout
 * strategy); the only exception is math formulas — kept in $…$ / $$…$$ LaTeX form.
 */
const HTML = [
  '[Document format · Plain HTML]',
  'From now on, write teaching documents entirely in HTML: except for math formulas, express everything with HTML tags without relying on Markdown fallback rendering —',
  '- Headings <h2>/<h3>, paragraphs <p>, lists <ul>/<ol>/<li>, emphasis <strong>/<em>, inline code <code>, tables <table>, all carrying Tailwind size and ink classes;',
  '- Layout, callouts, timelines, charts, and animations follow the typography guide and the component catalog (`api.design.component.list/get`);',
  '- The only exception is math formulas: still wrapped in $…$ / $$…$$ as LaTeX, not bound by "all HTML";',
  '- Partial edits to existing documents keep their current style; only new documents or full rewrites follow this strategy entirely.',
].join('\n')

export const DOC_FORMATS: DocFormat[] = [
  {
    id: 'hybrid',
    label: 'Hybrid (Markdown-first)',
    short: 'Hybrid',
    desc: 'Markdown first — HTML only for interaction and complex structure',
    instruction: HYBRID,
  },
  {
    id: 'markdown',
    label: 'Markdown only',
    short: 'Markdown',
    desc: 'Markdown syntax only (including LaTeX / plot), maximum compatibility',
    instruction: MARKDOWN,
  },
  {
    id: 'html',
    label: 'HTML only',
    short: 'HTML',
    desc: 'HTML throughout, formulas stay as $$',
    instruction: HTML,
  },
]

/** Default format. Used when a legacy settings file has no such entry */
export const DEFAULT_DOC_FORMAT: DocFormatId = 'hybrid'

/** Get all document format strategies (built-in + custom) */
export function allDocFormats(customDocFormats?: DocFormat[]): DocFormat[] {
  return [...DOC_FORMATS, ...(customDocFormats ?? [])]
}

/** Recognize an id (a hand-edited settings file / legacy data may carry another string); unrecognized falls back to the default one */
export function docFormatOf(id: unknown, customDocFormats?: DocFormat[]): DocFormat {
  const all = allDocFormats(customDocFormats)
  return all.find((f) => f.id === id) ?? DOC_FORMATS[0]
}

/**
 * Whether the current format has already been stated in this conversation.
 *
 * Same criterion as needsPersonaAnnounce: is there one live message carrying this format
 * id — inactive ones (already folded into the summary) do not count; those messages no
 * longer enter context, the model cannot see them. So after compaction the format is
 * re-added automatically; halfway through a long chat it does not quietly revert to the
 * default layout.
 */
export function needsDocFormatAnnounce(messages: ConversationMessage[], id: DocFormatId): boolean {
  return !messages.some((m) => !m.retired && m.docFormat === id)
}

/**
 * That hidden message: "from now on write in this format".
 *
 * hidden + mark: same shape family as personaMessage, also a **prompt injection**
 * (inject: 'prompt', no divider bar, merged into the process group — see agent/messageKind).
 * The id is supplied by the caller (only the host layer has crypto.randomUUID).
 * **role is assistant**: the format is a declaration of "how to do it" (see the division
 * note in personaMessage).
 */
export function docFormatMessage(
  id: DocFormatId,
  at: number,
  uuid: string,
  customDocFormats?: DocFormat[],
): ConversationMessage {
  const format = docFormatOf(id, customDocFormats)
  return {
    id: uuid,
    role: 'assistant',
    parts: [{ type: 'text', text: format.instruction }],
    ts: at,
    hidden: true,
    mark: t('Document format · {0}', t(format.label)),
    docFormat: format.id,
    inject: 'prompt',
  }
}

/**
 * Layout reminder for the whole teaching document written: when the body carries no layout
 * trace at all, note one line in the receipt.
 *
 * Why it belongs in the receipt: document quality is **invisible**. The model hands over a
 * plain text with no layout, and the receipt likewise only says "body N chars" — it has no
 * signal about what it did wrong. The prompt's guide gets diluted over a long chat, while the
 * receipt sits in view every round.
 *
 * **The format strategy participates in the judgment**: the plain Markdown tier says
 * nothing overall — its body should carry no class anyway, and the reminder would only push
 * the model the wrong way; under hybrid and plain HTML, HTML classes and Markdown
 * structural traces (quote / table / code fence) all count as "has layout", and a draft is
 * one with none of them.
 *
 * Three boundaries, all "do not nag": only teaching documents count (notes are where the
 * learner writes); only whole-document writes count (appending a prose paragraph, changing a
 * wording should not carry layout); too-short ones do not count (taking a placeholder spot is
 * normal). format is passed in by the caller (loadAgentSettings().docFormat) — this file
 * cannot depend back on settings.
 */

/** Markdown-side structural traces: leading quote blocks, table rows, plot / pisc fences (counted together with HTML classes as "has layout") */
const MD_STRUCTURE = /(?:^>|^\s*\|.*\||^```(?:plot|pisc))/m

export function layoutHintOf(kind: 'teaching' | 'note', content: string, format: DocFormatId): string {
  if (kind !== 'teaching') return ''
  if (content.length < 400) return ''
  if (format === 'markdown') return ''
  if (/class\s*=/.test(content)) return ''
  if (MD_STRUCTURE.test(content)) return ''
  return (
    '\n(Reminder: this body has no layout trace at all. A teaching document needs structure — Markdown quotes / tables / diagram fences, ' +
    'or callouts / two columns / steps / charts per "Document layout and visual presentation" (following the current "document format" strategy), ' +
    'then write the whole document back once.)'
  )
}

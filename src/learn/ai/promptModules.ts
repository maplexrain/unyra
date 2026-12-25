/**
 * This file owns: the layout / writing spec text for content shapes (doc-html,
 * rich-animation).
 *
 * Architecture state after the 2026-11 slim-down refactor: these two specs are
 * **statically injected with the system prompt on the first turn**; they are the
 * high-frequency companion for 'writing teaching docs / animations'. Visual components
 * such as function graphs have moved to the design-resource directory, queried
 * dynamically by the agent via `api.design.component`; static domain-syntax modules are
 * no longer maintained.
 *
 * Discipline:
 * - **Keep text in sync with implementation**: if the renderer changes the writing, the
 *   note here changes too; class names in examples are load-bearing — compressing copy
 *   must not alter the class string.
 * - Charts and other visual components always go through the component directory (Plot /
 *   Chart / …); the HTML recipe carries no charts.
 */
import type { ConversationMessage } from '../../agent/types'
import { t } from '../../i18n'

export interface PromptModule {
  /** Stable identifier */
  key: string
  /** Name shown on the interface divider bar (mark = prompt module · {title}) */
  title: string
  /** Full text injected into context */
  text: string
}

export const PROMPT_MODULES: PromptModule[] = [
  {
    key: 'rich-animation',
    title: 'Rich media animation',
    text: `Rich-media animation (built-in document animations, SVG SMIL, and inline CSS animations). Keep motion restrained: at most one or two per screen, serving explanation itself, never decorative noise.
- Use the four built-ins first (write them as utility classes in body text): animate-doc-fade, animate-doc-rise, animate-doc-grow (with origin-bottom, grows and fades in from small), animate-doc-draw (with pathLength="1" and stroke-dasharray="1" for line growth). Ninety percent of "you need motion to understand it" cases are covered by these four.
- Inline SVG animation (use SMIL for processes that need motion to be understood: wave propagation, vector rotation, limit approximation): <animate>, <animateTransform>, <animateMotion>, <set> are available; add repeatCount="indefinite" to loop:
  <svg viewBox="0 0 200 60"><circle r="6" fill="#a8432f">
    <animateMotion dur="3s" repeatCount="indefinite" path="M10,30 L190,30"/></circle></svg>
- Inline CSS animation (use <style> + @keyframes for continuous motion: pulses, highlights, rotations):
  <style>.moji-demo-pulse{animation:pulse 1.6s ease-in-out infinite}
  @keyframes pulse{0%,100%{opacity:1}50%{opacity:.35}}</style>
  <span class="moji-demo-pulse">A point that is pulsing</span>
- Every selector in an inline <style> must carry a project-unique prefix (such as .moji-demo-xxx) to avoid style leakage; using a different prefix per animation is recommended.
- In SVG, fill / stroke use concrete colors or currentColor and must be readable in both light and dark themes (never use pure black or pure white only).
- Inline HTML must be well closed; if unsure whether a form renders, fall back to plain Markdown.`,
  },
  {
    key: 'doc-html',
    title: 'Document layout and visual presentation',
    text: `## Document layout and visual presentation (teaching handout layout and component spec)

> A document with only headings and paragraphs is not a handout (the renderer only gives bare tags fallback styling). Every teaching document should include at least 3–4 structured visual components (using \`\`\`component fences, supplemented by native tables and formulas). Charts, function plots, AIQA, video collections, source quotes, and PISC are built into the component catalog — check \`api.design.component.list/get\` before writing; never hand-write elaborate inline SVG or native HTML charts.

### 1. Canvas assumptions and design tokens
1. Canvas size: body column defaults to \`1000px\`, usable content width about \`945px\`.
2. Paper-and-ink theme tokens (follow light/dark themes; never hard-code harsh pure colors):
   - Background layers: \`bg-paper\` (paper) / \`bg-card\` (raised) / \`bg-sunken\` (slightly recessed) / \`bg-inset\` (deep inset) / \`bg-mark\` (highlighter)
   - Ink layers: \`text-ink-strong\` (main heading) / \`text-ink\` (body) / \`text-ink-soft\` (secondary) / \`text-ink-faint\` (caption)
   - Line layers: \`border-line\` / \`border-line-strong\`
   - Semantic colors: \`seal\` (vermilion, primary accent) / \`ok\` (bamboo, correct conclusion) / \`warn\` (amber, pitfall warning), all with text- / bg- / border- prefixes
3. Typography hard rules: always use \`em\` for font sizes, never px (body supports proportional scaling; common levels 0.72 / 0.8 / 0.88 / 0.96em, large numbers 1.45–1.75em); use \`tabular-nums\` for table and chart numbers; never round containers or cards (no rounded-lg / md / sm; keep crisp right-angle structure) — only step-number circles and tiny status dots may use \`rounded-full\`; borders beat shadows.

### 2. Four layout aesthetic disciplines (must read)
1. Visual breathing room (no box stacking): never cut the whole document into dozens of consecutive cards — put 1–2 paragraphs of plain Markdown transition between any two components; whitespace, type hierarchy, and a thin divider are more readable than borders everywhere.
2. Color noise reduction: high-saturation semantic colors (seal / ok / warn) go only to the 1–2 core focal data points; use \`bg-seal/40\`, \`bg-ink-soft/40\`, or \`bg-sunken\` for supporting elements — there must be dark for light to read.
3. Restrained animation: growth / line drawing / fade-in only on charts that convey a process; at most one animation per screen; never animate what a static view explains.
4. Word-image interplay: give every component a caption, and explicitly point to "X in the figure" in the adjacent body text — charts are links in the reasoning chain, not decorative padding.`,
  },
]

/**
 * One module message: a hidden **assistant** message; promptModule serves
 * de-duplication.
 *
 * A module is a **declaration** of 'how to do it' (layout recipe, procedure) — fixed
 * content, declared once, not repeated in the same context, on the assistant side; the
 * instruction of 'what to do' (workflow, user message) is user. Same shape family as
 * personaMessage, also a **prompt injection** (inject: 'prompt'): it does not split
 * turns; in the UI it is laid out item by item alongside thoughts and tool calls (see
 * agent/messageKind and panel/partGroups).
 */
export function promptModuleMessage(mod: PromptModule, uuid: string, at: number): ConversationMessage {
  return {
    id: uuid,
    role: 'assistant',
    parts: [{ type: 'text', text: mod.text }],
    ts: at,
    hidden: true,
    mark: t('Prompt module · {0}', t(mod.title)),
    promptModule: mod.key,
    inject: 'prompt',
  }
}

/**
 * De-duplication criterion: which modules in keys are **not yet** present in the live
 * context.
 *
 * Both shapes count as 'already injected':
 * - a prompt-module fragment in a reply (mid-loop boundary injection, see agent/types);
 * - a standalone hidden message injected at turn start (workflow trigger; the field is
 *   on the message).
 * Only !retired count — something folded away by compression no longer enters context
 * and must be allowed to re-inject (same criterion as needsPersonaAnnounce). The message
 * list the caller passes must share the same source as the history actually sent this
 * request (the same Conversation.messages).
 */
export function missingPromptModules(messages: ConversationMessage[], keys: string[]): string[] {
  const alive = new Set<string>()
  for (const m of messages) {
    if (m.retired) continue
    if (m.promptModule) alive.add(m.promptModule)
    for (const p of m.parts) {
      if (p.type === 'prompt-module') alive.add(p.key)
    }
  }
  return [...new Set(keys)].filter((k) => !alive.has(k))
}

/**
 * UI display: the title of one module key. Unknown keys (leftovers from legacy
 * conversations — retired modules, deleted procedures) return null; the caller falls
 * back to the key itself; 'wf:<id>' is the prompt module of a registered workflow (see
 * learn/workflows's workflowModules).
 */
export function promptModuleTitleOf(key: string): string | null {
  if (key.startsWith('wf:')) return 'Workflow procedure'
  return PROMPT_MODULES.find((m) => m.key === key)?.title ?? null
}

/** Fetch one module's full text (throws when not found) */
export function moduleTextOf(key: string): string {
  const mod = PROMPT_MODULES.find((m) => m.key === key)
  if (!mod) throw new Error('Unknown prompt module: ' + key)
  return mod.text
}
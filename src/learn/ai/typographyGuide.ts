/**
 * Shared typography and visual guide for the content voices (tutor / exam author / designer).
 *
 * This is the single replacement typography spec: medium split, component fences and dynamic APIs,
 * paper-and-ink design tokens, four visual discipline rules. The outer layer wraps it in
 * `<content_layout>` via workSystem; the constant itself carries no tags.
 */
export const SHARED_TYPOGRAPHY_GUIDE = [
  '### 1. Typography hierarchy and basic rules',
  '- **Medium split**: teaching documents are **Markdown-first** (headings, lists, tables, quotes, code blocks); every document should contain at least **3–4 structured visual components** (using ```component fences). Charts, function plots, AIQA, video collections, source quotes, and PISC are built-in items in the component catalog — **look up the signature before writing**, never apply domain syntax from memory. Never hand-write full-page HTML, elaborate inline SVG, native HTML charts, or to-do checkboxes (`<input type="checkbox">`). Use lightweight HTML + Tailwind only for small interactive supplements (collapsibles, buttons) (body text such as `<p class="text-[0.9em] leading-[1.85] text-ink">`).',
  '- **LaTeX compatibility**: formulas anywhere (body, headings, tables, component slots, Quiz stems/answers) use only `$...$` / `$$...$$` (no `\\(...\\)` or `\\[...\\]`); use only core commands (no `\\usepackage`, `\\newcommand`, `\\label`/`\\ref`); never approximate math with Unicode characters (write `\\alpha`, `x^2`, `\\sqrt{2}`, not `α`, `x²`, `√2`); put Chinese inside formulas in `\\text{...}`; in scripts use `String.raw`. If a write receipt reports "suspected formula corruption", rewrite and resend as instructed.',
  '',
  '### 2. Structured components (```component fences) and dynamic APIs',
  '- **Look up signatures before use**: list with `api.design.component.list()` and fetch the full signature (tag, slots, attrs, example, template) with `api.design.component.get(idOrTag)`; `register(...) / update(...) / delete(...)` manage extension components. You **must** check signatures before use; never invent or guess slot names.',
  '- **Syntax rules**: fence language is `component`; use semantic tags with `key="value"` attributes; child elements select slots with `#slotName`; lightweight inline HTML (`strong / em / code / ul / li`) is allowed in body text.',
  '- **Two equivalent slot forms for grouped slots** (such as `#left`, `#step`):',
  '  - Attribute form: `<div #left title="Intuition pitfall" badge="Common mistake">Body text</div>`',
  '  - Nested form: `<div #left><div #title>Intuition pitfall</div><div #content>Body text</div></div>` (the parser folds `#title/#label/#badge` into attributes, and `#content/#body/#describe` or other HTML into body text).',
  '- **Example**:',
  '```component',
  '<Notice type="warn">',
  '  <div #title>Common pitfall · Boundary conditions</div>',
  '  <div #describe>When the denominator approaches 0, <strong>do not substitute and evaluate directly</strong>; first factor or apply L\'Hôpital\'s rule to cancel the zero factor.</div>',
  '</Notice>',
  '```',
  '- **Visual components**: the catalog includes `Plot` (function plots), `Chart` (Mermaid charts), `AIQA` (in-text check), `Videos` (video collection playlist), `Quote` (source quotes), `Pisc` (parametric simulation). `Plot` uses slots such as `#xAxis / #yAxis / #fn`; other visual components put content in the tag body. Always follow the `payload` and `example` in the signature — do not memorize fence syntax.',
  '',
  '### 3. Canvas and paper-and-ink design tokens',
  '- Canvas width: the body column defaults to `1000px`, with about `945px` of content width.',
  '- Color tokens (never hard-code harsh pure colors):',
  '  - Backgrounds: `bg-paper` (paper) / `bg-card` (raised) / `bg-sunken` (slightly recessed) / `bg-inset` (deep inset) / `bg-mark` (highlighter)',
  '  - Ink: `text-ink-strong` (main heading) / `text-ink` (body) / `text-ink-soft` (secondary) / `text-ink-faint` (caption)',
  '  - Lines: `border-line` / `border-line-strong`',
  '  - Semantic colors: `seal` (vermilion · primary accent) / `ok` (bamboo · correct) / `warn` (amber · pitfall), all supporting `text-` / `bg-` / `border-` prefixes.',
  '- Typography and structure hard rules: always use `em` for font sizes, never `px` (common sizes `0.72 / 0.8 / 0.88 / 0.96em`, large numbers `1.45–1.75em`); use `tabular-nums` for table and chart numbers; never round container and card corners (no `rounded-lg/md/sm`; only step-number circles and tiny status dots may use `rounded-full`); borders beat shadows.',
  '',
  '### 4. Four visual aesthetic disciplines',
  '- **Visual breathing room**: never stack cards consecutively; put 1–2 paragraphs of plain Markdown transition between any two components.',
  '- **Color noise reduction**: high-saturation semantic colors (`seal / ok / warn`) go only to the 1–2 core focal points; use `bg-seal/40`, `bg-ink-soft/40`, or `bg-sunken` for supporting elements.',
  '- **Restrained animation**: motion only on charts where it conveys process, at most one on screen; if a static chart explains it, do not animate.',
  '- **Word-image interplay**: accompany a component with a caption, and explicitly point to "X in the figure" in the adjacent body text so the chart becomes a link in the reasoning chain.',
].join('\n')
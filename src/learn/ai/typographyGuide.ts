/**
 * Shared typography and visual guide for the content voices (tutor / exam author / designer).
 * Single source wrapped into `<content_layout>` by workSystem; component signatures/examples are
 * fetched on demand through api.design.component.get, so only durable rules live here.
 */
export const SHARED_TYPOGRAPHY_GUIDE = [
  '### 1. Typography hierarchy and basic rules',
  '- Medium split: teaching documents are Markdown-first (headings, lists, tables, quotes, code blocks) plus 3–4 structured visual components in a `component` fence (open with a standalone ```component line and close with ```): charts, plots, AIQA, videos, quotes, PISC. Never hand-write full-page HTML, large inline SVG, native charts or checkboxes; lightweight HTML + Tailwind only for small interactive pieces.',
  '- LaTeX compatibility: formulas anywhere use only `$...$` / `$$...$$` (no `\\(...\\)` or `\\[...\\]`); use only core commands (no `\\usepackage`, `\\newcommand`, `\\label`/`\\ref`); never approximate math with Unicode characters (write `\\alpha`, `x^2`, `\\sqrt{2}`, not `α`, `x²`, `√2`); Chinese inside formulas in `\\text{...}`; scripts use `String.raw`. On a "suspected formula corruption" receipt, rewrite and resend.',
  '- Links use in-app forms only: `[node](unyra:nodes/<nodeId>)` or title path `[导数](unyra:nodes/高等数学/导数)` (every segment a real child of the previous one), goal file `[file](@files/<file>)` / `[data](@goal/<file>)`, image `[figure](@files/<fileName>)`, external `[source](https://…)`. Never `C:/…`, `file://…` or a bare relative path.',
  '',
  '### 2. Structured components (`component` fences)',
  '- Look up signatures before use: `api.design.component.list()` / `get(idOrTag)` returns tag, slots, attrs and example; never invent slot names.',
  '- Syntax: fence language `component`; semantic tags with `key="value"` attrs; `<div #slotName>` selects slots; inline HTML (`strong / em / code / ul / li`) is allowed in body text. Visual components: `Plot` (`#xAxis / #yAxis / #fn`), `Chart`, `AIQA`, `Videos`, `Quote`, `Pisc`, `Takeaway`, `Example`, `Terms` — follow the returned example.',
  '- Fences inside `execute` code: three backticks close the template string; avoid literal fences with `const F = String.fromCharCode(96, 96, 96)` and `${F}` alone on fence lines. A rejected body wrote nothing: fix fences and resubmit.',
  '',
  '### 3. Paper-and-ink theme tokens',
  '- Canvas: column defaults to `1000px` (~`945px` content).',
  '- Tokens (never hard-code harsh pure colors): backgrounds `bg-paper` / `bg-card` / `bg-sunken` / `bg-inset` / `bg-mark`; ink `text-ink-strong` / `text-ink` / `text-ink-soft` / `text-ink-faint`; lines `border-line` / `border-line-strong`; semantic `seal` / `ok` / `warn` with `text-` / `bg-` / `border-` prefixes.',
  '- Font sizes in `em`, never `px` (`0.72 / 0.8 / 0.88 / 0.96em`, large numbers `1.45–1.75em`); `tabular-nums` for numbers; no rounded containers/cards (only step-number circles and tiny dots use `rounded-full`); borders beat shadows.',
  '',
  '### 4. Visual discipline',
  '- Never stack cards consecutively; put 1–2 paragraphs of Markdown between components. Semantic colors (`seal / ok / warn`) only on 1–2 focal points; supporting elements use `bg-seal/40` or `bg-sunken`. Motion only on charts where it conveys process, at most one per screen. Give each component a caption and refer to it from adjacent text.',
  '',
  '### 5. Illustrations',
  '- Use a real picture for concrete shapes, apparatus, organisms, circuits or scenes prose describes badly; abstract structures are usually better as a `Plot` / `Chart` or a one-line reason. Skip decorative images.',
  '- Fetch via `api.web.images`: harvest a cited page first (`{ url, query: "<concept>", maxImages: 10 }`); blind keyword search (`{ query: "<topic> diagram | figure", maxImages: 6 }`) at most once. Results download into the goal as `{ ref: "@files/<fileName>", caption, width, height }`; inspect attached images before using them.',
  '- Embed only local refs: `![short caption](@files/<fileName>)`; never remote URLs. 1–3 pictures per handout, placed where the reasoning needs them; reject wrong subject, watermarks, UI screenshots or unreadable images.',
].join('\n')

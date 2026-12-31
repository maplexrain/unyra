/**
 * Shared visual-quality prompt for free-form interactive cards.
 *
 * Kept out of roleWorkGuide / apiRegistry so the role layer, the work layer and the compact API
 * quick reference cannot drift into three different ideas of what a good card looks like.
 * This is prompt guidance, not a component library: the card still writes its own HTML + JS.
 */

/**
 * Compact role-prompt summary. The full field contract and visual guide stay in
 * `api.chat.send.__help()` (apiRegistry) and are loaded on demand instead of duplicated in
 * the always-on role system prompt.
 */
export const INTERACTIVE_CARD_ROLE_SUMMARY =
  '`interactive` is an optional free-form HTML action card on user / group channels only (`{ title?, description?, html, js?, access?, wait?, state? }`); it is not a second body. Design it as an action surface with theme tokens, one primary action, and visible selected/loading/success/error states; submit one complete payload with `wait:true`. Full fields, size limits and visual rules: `api.chat.send.__help()`.'

/** One-line visual-quality reminder kept in compact quick references. */
export const INTERACTIVE_VISUAL_SUMMARY =
  'Visual quality: make the card look like a finished product surface, not a form dump — one primary action, selectable tiles for choices, a styled file drop zone instead of a raw input, theme tokens only, and clear selected / loading / success / error states.'

/** Full version, appended wherever chat.send's interactive contract is documented. */
export const INTERACTIVE_VISUAL_GUIDE = [
  'Make the card look like a finished product surface, not a form dump.',
  '- The host already draws the outer card, title and border: do not repeat the title, add another card frame, or build a full-page hero. Start with content.',
  '- Hierarchy: at most one primary action (solid `bg-seal`); secondary actions quiet (`bg-elevated` or text); destructive actions separated. Never render a row of identical loud buttons.',
  '- Spacing and type: 8pt rhythm (`space-y-3/4`, `gap-3`), aligned edges, `text-sm` body, one `text-base` section label at most, `text-ink-soft` for secondary copy. The host already adds body padding, so use spacing between blocks instead of wrapping everything in another padded card. No giant headings or long paragraphs.',
  '- Selection sets (images, avatars, options): responsive grid of equal tiles with a fixed aspect ratio, `overflow-hidden`, `object-cover`, `rounded-lg`; label under the tile; selected state via `ring-2 ring-seal` plus a check badge, not a separate loud CTA under every tile. When the choice itself is the action, make the tile the button so one click applies it. For `@files/<fileName>` assets, use a static `<img src="...">` or `await message.asset(ref)`; when JS creates the image, assign the returned `data:` string to `img.src`, never an object or a raw ref.',
  '- Forms: label above, helper/error text below. Hide native file inputs (`sr-only`) behind a dashed drop-zone `<label>` with an icon, accepted types and a browse hint; after selection show a thumbnail/name and a remove action. Never expose a bare `<input type="file">` or a browser-default button.',
  '- Theme: use `bg-card` / `bg-elevated` / `bg-sunken`, `text-ink*`, `border-line`, `bg-seal` and tints such as `bg-seal/10`; no hardcoded white/black/gray, heavy shadows or decorative gradients (`text-white` is fine only on a solid `bg-seal` fill). It must read correctly in light, dark and custom themes.',
  '- States: style ready / hover / focus-visible / active / disabled / loading / success / error. Disable actions while uploading, show inline progress or errors, and replace the form with a compact success confirmation after submit instead of leaving stale controls.',
  '- Responsive: design for the real bubble width (roughly 320–520px); `w-full`, `min-w-0`, collapsing grids, no horizontal scroll, tap targets at least 36px. Let the host auto-size the card; set `height` only when a fixed scroll area is intentional.',
  '- Default compact chooser: one helper line → selectable tiles → one primary confirm, or make the tile itself the action → inline status. Do not stack several section headers in a small card.',
  '- Restraint and accessibility: real `<button type="button">` and `<label for>`, keyboard focus, `aria-pressed` / `aria-live` where relevant; icons only when they clarify (inline SVG, not emoji wallpaper); one decision per card, no fake stats, browser chrome or nested cards. If unsure, improve alignment, spacing and type instead of adding ornament.',
  '- Before sending, self-check: no duplicated title/frame, no bare native control, at most one primary action, every color from a theme token, and a visible selected/loading/success state.',
].join('\n')
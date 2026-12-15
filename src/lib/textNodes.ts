/**
 * What this file owns: the single rule for 'text in which structures does not take part
 * in location'. Three places share one list, but it's deliberately two tiers.
 *
 * Why two tiers instead of one: the uses differ.
 * - The quote map (lib/quoteFocus) and the 'rendered state → source offset' map
 *   (lib/sourceMap) handle body text only; typeset formula pieces and characters in
 *   graphics don't match the source in shape, so skipping them is enough.
 * - Document location (lib/docDom) also needs a landing point: the cursor shouldn't
 *   land on buttons, and buttons shouldn't be treated as 'this spot', so this tier adds
 *   two selectors on top of the one above.
 *
 * Earlier the three places each wrote their own string; the docDom one had two extra
 * selectors while its comment claimed 'same rule as lib/quoteFocus' — comment and code
 * didn't match, so the next person who tried to 'unify this' would delete the button
 * exclusions. Collected here, the difference is explicit.
 */

/** Typeset formulas, code blocks, plots, simulation cards: their text doesn't match the source in shape, so skip them for location and mapping */
export const SKIP_SELECTOR = 'pre, code, .katex, .katex-display, .moji-plot, .moji-mermaid, .moji-pisc'

/** The location tier: on top of the above, exclude buttons (the cursor shouldn't land on buttons; see docDom's usage) */
export const SKIP_SELECTOR_INTERACTIVE = SKIP_SELECTOR + ', button, [role=button]'

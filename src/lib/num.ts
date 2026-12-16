/**
 * Number helpers: coerce an external value into a number usable in arithmetic.
 *
 * Both come from the 'translation gateway usage' line: the token counts the gateway returns may be
 * strings, null, or missing entirely, and the three protocol parsers each copied the same verbatim
 * implementation, so it lives here. The point of sharing it is the consistent rule: **no value
 * means 0**, not NaN, not undefined — the upper layer adds, computes hit rate and draws the ring off
 * this; one divergent fallback would introduce one more NaN.
 */

/** Return a finite number; anything unavailable (missing field, string, NaN, Infinity) falls back to 0. */
export const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** Clamp to the [lo, hi] range. */
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/**
 * Small helpers shared by V4 kind implementations.
 *
 * Deliberately pure functions only: no import of any store / graph / UI module, and no module-level
 * mutable state. `slugKey` matches V3's `graph/nodes.normalizeKey` rule (trim, lowercase, strip
 * whitespace); a copy lives here rather than an import so `src/learn/v4/` does not depend back on
 * the V3 graph aggregation layer.
 */

/** Recognize only when exactly one string remains; everything else gets the default */
export function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

/** String after trimming leading / trailing whitespace */
export function trimmed(value: unknown): string {
  return text(value).trim()
}

/** Safe array access; non-array is always empty */
export function list<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : []
}

/** Truthiness check for an object (non-null, non-array) */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** Dedup key, same rule as V3 normalizeKey */
export function slugKey(title: string): string {
  return title.trim().toLowerCase().replace(/[\s\u3000]+/g, '')
}

/** Fold any input into a finite number (invalid / NaN falls back to fallback) */
export function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** Card subtitle join: pieces linked with ·, empty pieces dropped automatically */
export function joinBits(bits: Array<string | undefined | false>): string {
  return bits.filter((b): b is string => !!b).join(' · ')
}

/** Text summary: flatten line breaks and truncate, for the card excerpt */
export function excerpt(body: string, max = 80): string {
  const flat = body.replace(/\s+/g, ' ').trim()
  return flat.length > max ? flat.slice(0, max) + '…' : flat
}

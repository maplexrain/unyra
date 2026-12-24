/**
 * 'Is this an object' — the first guard when parsing external JSON.
 *
 * Kept as a standalone file: the Anthropic / CommandCode / Responses protocols and lib/relayStore
 * each copied the same implementation, four verbatim copies. They all face JSON coming from
 * outside (gateway replies, legacy files on disk), and before touching every field each one must
 * ask this question; the judgment must stay consistent — reject null and arrays, keep only real
 * key-value objects.
 */
export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

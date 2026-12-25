/**
 * This file owns small helpers shared across settings: base input styling and three pure
 * functions (header parse/backfill, context-window display).
 */

import { t } from '../../i18n'

export const inputBase =
  'min-w-0 rounded-lg border border-line bg-card px-3 py-2 text-[12px] text-ink-strong outline-none transition placeholder:text-ink-faint focus:border-seal/60 focus:ring-2 focus:ring-seal/15'

/* ---------- Helpers ---------- */

export function parseHeaders(text: string): { value?: Record<string, string>; error?: string } {
  const trimmed = text.trim()
  if (!trimmed) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return { error: t('The headers are not valid JSON') }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { error: t('The headers must be a JSON object') }
  const entries = Object.entries(parsed as Record<string, unknown>)
  if (entries.some(([, v]) => typeof v !== 'string')) return { error: t('Header values must be strings') }
  return { value: Object.fromEntries(entries) as Record<string, string> }
}

export const headersToText = (h?: Record<string, string>): string =>
  h && Object.keys(h).length ? JSON.stringify(h, null, 2) : ''

/** Context-window display: 120000 → 120K */
export function formatContext(n: number): string {
  if (!n) return t('Not set')
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0)}M`
  if (n >= 1000) return `${Math.round(n / 1000)}K`
  return String(n)
}

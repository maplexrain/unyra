/**
 * 'just now / N minutes ago / yesterday / Aug 12'.
 *
 * now is supplied by the caller: reading Date.now() during render is forbidden by React's purity
 * rules, so the clock must be passed in from outside (see useClock in lib/clock). Omitted for plain
 * function calls.
 *
 * The strings are wrapped with t() and parameterized here: the caller (recent list) displays the
 * returned value directly, with no extra wrapping on the display side.
 */
import { t } from '../i18n'

export function relativeTime(ts: number, now = Date.now()): string {
  const diff = now - ts
  const minute = 60_000
  const hour = 3_600_000
  const day = 86_400_000
  if (diff < minute) return t('Just now')
  if (diff < hour) return t('{0} min ago', Math.floor(diff / minute))
  if (diff < day) return t('{0} h ago', Math.floor(diff / hour))
  if (diff < 2 * day) return t('Yesterday')
  const d = new Date(ts)
  if (d.getFullYear() === new Date(now).getFullYear()) {
    return t('{0}/{1}', d.getMonth() + 1, d.getDate())
  }
  return t('{0}/{1}/{2}', d.getFullYear(), d.getMonth() + 1, d.getDate())
}

/**
 * Pad to two digits: `9` → `09`.
 *
 * Reason for extracting and exporting: this was previously written once in each of several modules
 * (study day, exam copy, this clock), under four different names (pad / p / pad2). Padding looks
 * minor, but a missing digit in a date means a different day, so there can be only one convention.
 * **Padding only**: no localization, no negative handling (the caller guarantees the range).
 */
export const pad2 = (n: number): string => String(n).padStart(2, '0')

export function formatClock(ts: number): string {
  const d = new Date(ts)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

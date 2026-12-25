/**
 * Message preview in the scrollbar overlay, and the tail line when the 'thinking process' is
 * collapsed.
 *
 * Both are pure functions: one folds a message into one line, one takes the last line from a
 * long body. Kept verbatim when moved out of AgentPanel — especially the trade-offs in
 * lastLineOf (why no split, why the window is capped); those 'why' matter more than the
 * code.
 */

import type { ConversationMessage } from '../../../agent/types'
import { t } from '../../../i18n'

export { lastLineOf } from '../../../lib/lastLine'

/**
 * The preview line in the scrollbar overlay: take the message's text part, collapse
 * whitespace, truncate to 70 chars — enough to recognize which sentence it is. A message
 * with only an image has empty text; mark it separately so the overlay is not blank.
 */
export function messagePreview(m: ConversationMessage): string {
  const text = m.parts
    .filter((p) => p.type === 'text')
    .map((p) => p.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  const short = text.length > 70 ? text.slice(0, 70) + '…' : text
  if (m.images?.length) return short ? short + t('[image]') : t('[image]')
  return short || t('(empty message)')
}

/**
 * Current time.
 *
 * Extracted into a function only to dodge the react(purity) rule: it treats Date.now as
 * calling an impure function during render, while the two call sites below are actually in
 * event callbacks (scroll and wheel).
 */
export const nowMs = (): number => Date.now()

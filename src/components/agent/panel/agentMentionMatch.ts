/**
 * Matching rules for group-chat @ candidates (pure functions).
 *
 * Chinese names support full pinyin and initials; English names / aliases still match
 * case-insensitively as substrings. Its own file gives candidate filtering and tests a
 * stable entry, and keeps the pinyin-match module-shape check from being scattered across
 * components.
 */
import PinyinModule from 'pinyin-match'
import type { GroupChatAgent } from './GroupChatPanel'

const PinyinMatch: { match: (input: string, keys: string) => [number, number] | false } =
  (PinyinModule as { default?: typeof PinyinModule })?.default ??
  (PinyinModule as unknown as { match: (input: string, keys: string) => [number, number] | false })

/** Whether an agent matches the query after @: empty query shows everyone, otherwise real name or alias either hits */
export function agentMatchesMentionQuery(agent: Pick<GroupChatAgent, 'name' | 'aliases'>, rawQuery: string): boolean {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return true
  const fields = [agent.name, ...(agent.aliases ?? [])].map((x) => x.trim()).filter(Boolean)
  return fields.some((field) => {
    if (field.toLowerCase().includes(query)) return true
    // Pure English queries do not go through pinyin-match: it would parse the English string as pinyin too, which can produce unexpected hits.
    return /[\u3400-\u9fff]/.test(field) && PinyinMatch.match(field, query) !== false
  })
}

/**
 * Key that 'accepts the current highlighted item' in the @ candidate list.
 *
 * Enter keeps the old behavior; Tab completes only without modifier keys — Shift+Tab must
 * stay for focus move-back, and Alt/Ctrl/Meta+Tab for system window switching, not
 * swallowed by the composer.
 */
export function isMentionAcceptKey(e: {
  key: string
  shiftKey: boolean
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
}): boolean {
  return (e.key === 'Enter' && !e.shiftKey) || (e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey)
}

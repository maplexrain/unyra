/**
 * How an `@` aimed at the **person** is recognized and labelled in a bubble.
 *
 * The prompts never give the model the user's nickname: the role / work layer is told to write the
 * stable placeholder `@user ` (see roleWorkGuide + the chat.send cheat sheet; `@User` also shows up
 * because older text said so). The bubble then has to do two things at once:
 *
 * - **recognize** the placeholder, its capitalized form, and the localized word, so `@user` is not
 *   left as raw tokens in the text;
 * - **label** all of them with the real nickname, which is what the reader should see.
 *
 * Kept in one place because the direct chat, the group chat and the mind layer all resolve the same
 * mention; fixing the label map in only one of them is how `@user` used to leak through.
 */
import { t } from '../../../i18n'

/** Placeholder names the casts are told to use for the person */
const USER_TOKENS = ['user', 'User']

/** Names that resolve to the person: placeholders, the localized word, and the real nickname */
export function userMentionNames(userName?: string): string[] {
  const name = userName?.trim() ?? ''
  return [...new Set([...USER_TOKENS, t('User'), name].filter(Boolean))]
}

/** `@user` / `@User` / `@用户` → the nickname written inside the bubble */
export function userMentionLabels(userName?: string): Record<string, string> {
  const name = userName?.trim() ?? ''
  const labels: Record<string, string> = {}
  for (const token of userMentionNames(name)) labels[token] = name
  return labels
}
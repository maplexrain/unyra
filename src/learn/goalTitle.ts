/**
 * Automatic goal naming.
 *
 * A newly created goal gets a placeholder name like "New goal [n]"; once real
 * conversation starts, users do not go rename it, so the goal list stays a row of "New
 * goal". Here, after the **first user message in the group chat / private chat**, a short
 * name is derived from the intent of that line; it only applies while the goal still
 * carries its placeholder — a name the user edited manually must never be touched.
 *
 * Naming itself is a side channel: failure must not interrupt message sending. With no
 * model available, fall back to "the first 40 chars of the first message" — at least
 * more recognizable than the placeholder. The cap is hard-enforced by
 * `GOAL_TITLE_MAX_CHARS`, it does not rely on the model behaving.
 */
import type { LearnStore } from './types'
import { renameGoalInStore } from './v4/storeOps'
import { cleanTitle, GOAL_TITLE_MAX_CHARS, generateGoalTitle } from './title'

/**
 * Placeholder goal titles: empty string, a bare placeholder, and default numbering
 * "Name [n] / （n）". Only the English defaults are recognized; legacy Chinese default
 * names (`新目标`, `未命名目标`, `新目标 [n]`) are intentionally no longer treated as
 * placeholders — approved breaking change.
 */
const PLACEHOLDER_BARE = ['New goal', 'Untitled goal', 'Untitled']
const PLACEHOLDER_NUMBERED =
  /^(?:New goal|Untitled goal|Untitled)\s*[\[(（]\s*\d+\s*[\])）]$/

export function isUntitledGoalTitle(title: string | undefined | null): boolean {
  const text = (title ?? '').trim()
  if (!text) return true
  if (PLACEHOLDER_BARE.includes(text)) return true
  return PLACEHOLDER_NUMBERED.test(text)
}

/** Fallback when the model is unavailable: tidy the first message into one line of at most 40 chars */
export function fallbackGoalTitle(text: string): string {
  return cleanTitle(text, GOAL_TITLE_MAX_CHARS)
}

const naming = new Set<string>()

/**
 * If this goal still carries its placeholder, name it with `text` (the first user message)
 * and write it back. The caller may fire-and-forget; only one run per goal at a time;
 * failure falls back quietly to the fallback title.
 */
export async function maybeAutoNameGoal(opts: {
  getLatest: () => LearnStore
  set: (store: LearnStore) => void
  goalId: string | null | undefined
  text: string
}): Promise<void> {
  const { getLatest, set, goalId } = opts
  const source = opts.text.trim()
  if (!goalId || !source) return
  // Tests and early bridges give empty values before the store hydrates; naming is a side channel and must not crash message sending
  const goals = getLatest()?.goals
  if (!Array.isArray(goals)) return
  const goal = goals.find((g) => g.id === goalId)
  if (!goal || !isUntitledGoalTitle(goal.title)) return
  if (naming.has(goalId)) return

  naming.add(goalId)
  try {
    let title = ''
    try {
      title = await generateGoalTitle({ text: source })
    } catch {
      // No model / network failure: fall back to the first message first; no retry next round (the title is no longer a placeholder)
      title = fallbackGoalTitle(source)
    }
    if (!title) return

    // When the model comes back the goal may already be renamed or deleted by the user: reread the latest state and change only the one still placeholder
    const latest = getLatest()
    const current = latest?.goals?.find((g) => g.id === goalId)
    if (!current || !isUntitledGoalTitle(current.title)) return
    const renamed = renameGoalInStore(latest, goalId, title)
    if (renamed.ok) set(renamed.store)
  } finally {
    naming.delete(goalId)
  }
}

/**
 * Default title for a newly created learning goal.
 *
 * Persisted naming rule (stable across UI language; a stored title must not change
 * meaning when the locale switches):
 * - Every persisted default is the numbered constant `New goal [n]`. A bare `New goal`
 *   is never written, so stored defaults never mix bare and numbered forms.
 * - `n` is one more than the largest number among existing `New goal [n]` entries;
 *   an empty store starts at `[1]`. Half-width `[n]` and full-width `（n）` brackets
 *   are both recognized when reading existing entries.
 * - Bare placeholders (`New goal`, `Untitled goal`) and any other title do not hold a
 *   number slot and do not move the counter.
 * - Legacy Chinese default names (`新目标`, `未命名目标`, `新目标 [n]`) are intentionally
 *   NOT recognized: this is an approved breaking change, see `src/learn/goalTitle.ts`.
 *
 * The prefix is an English data constant, not a render string; the user-facing
 * fallback label lives in the zh dictionary via `t('Untitled goal')`.
 */

const DEFAULT_GOAL_PREFIX = 'New goal'
const COUNTED_TITLES = [/^New goal\s*[\[(（]\s*(\d+)\s*[\])）]$/]

/**
 * Next persisted default title: max existing `New goal [n]` number + 1, else `[1]`.
 * Titles that are missing, empty, bare placeholders, or non-matching do not count.
 */
export function nextDefaultGoalTitle(goals: readonly { title?: string }[]): string {
  let max = 0
  for (const goal of goals) {
    for (const re of COUNTED_TITLES) {
      const m = re.exec(goal.title ?? '')
      if (m) max = Math.max(max, Number(m[1]))
    }
  }
  return `${DEFAULT_GOAL_PREFIX} [${max + 1}]`
}

/**
 * Default name for a new learning goal: the user does not type a title; the number increments
 * among existing 'New Goal [n]' entries.
 *
 * Compatible with the old formats (half-width / full-width brackets); take the existing max
 * number + 1.
 */

export function nextDefaultGoalTitle(goals: readonly { title?: string }[]): string {
  let max = 0
  for (const goal of goals) {
    const m = /^新目标\s*[\[(（]\s*(\d+)\s*[\])）]$/.exec(goal.title ?? '')
    if (m) max = Math.max(max, Number(m[1]))
  }
  return `新目标 [${max + 1}]`
}

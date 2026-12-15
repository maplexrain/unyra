/**
 * Which tab the top-bar 'agent' entry should open.
 *
 * Origin (one of the entry points behind the user's 2026-12-02 second report): this button
 * originally ran `group?.tabs.find((t) => t.ref.kind === 'agentTeam')` — it found the first
 * agent-team tab in the group, with no relation to which target is current. The tab-group reuse
 * mechanism allows several targets' agent tabs to sit in the same slot
 * (`ensureGoalAgentTeamTab` opens the fixed tab in the slot holding the anchor outline, see
 * groups/goalAgentTeam). So clicking 'agent' on b opened the group's first tab — likely a's:
 * the session list switched to a's, while activeGoalId was still b and the explorer still
 * highlighted b.
 *
 * The only criterion: this entry belongs to the **current target**, so it opens that target's
 * tab. Only when the current target has no agent tab of its own (old archive / just-created
 * goal) does it fall back to any group tab, and only then open a new one.
 */

import type { LearnTab } from '../../../learn/types'

/** The agent-team tab id in the group belonging to goalId; fall back to the group's first agent-team tab, or null if none. */
export function agentTeamTabIdFor(
  tabs: readonly LearnTab[] | undefined,
  goalId: string | null | undefined,
): string | null {
  const teams = (tabs ?? []).filter((t) => t.ref.kind === 'agentTeam')
  const mine = goalId
    ? teams.find((t) => t.ref.kind === 'agentTeam' && t.ref.goalId === goalId)
    : undefined
  return (mine ?? teams[0])?.id ?? null
}

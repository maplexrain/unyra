/**
 * Group-chat goal text convention: an explicit `@role-name ` in the body is more
 * trustworthy than the to / cc the model passes separately.
 *
 * The model sometimes writes '@TutorTurtle ' while also setting `to: "designer"`, or
 * mixes up goal names; trusting only to / cc would misaddress the recipient. This only
 * claims the @'d role from the body; the host then delivers based on the body result. A
 * role name accepts both the profile display name and the default name, so @ on the
 * default name still works after a rename.
 *
 * **The @ syntax is strict: `@name` must be followed immediately by a space
 * (half-width or full-width)**. `@TutorTurtle, please…` without a separating space, or
 * a trailing `@TutorTurtle` at message end, do not count as a successful mention —
 * otherwise prefixes like '@Tutor' and '@TutorTurtle' would falsely hit each other, and
 * the user could hardly tell whether someone was actually mentioned. Newlines and
 * tabs do not substitute for this space.
 */
import type { AgentProfileId } from '../../agent/agentProfile'

export interface MentionRole {
  id: AgentProfileId
  /** Names this role can be @'d by (profile name + default name) */
  names: string[]
}

/** Separator that must appear after `@name`: a half-width or full-width space; newline and tab do not count */
const MENTION_SEPARATOR = /^[ \u3000]$/

/**
 * Where `@name ` appears in the body; -1 when absent.
 *
 * The character after each occurrence is checked, not a simple `includes`:
 * `@TutorTurtle, please` does not count, `@TutorTurtle` (body end) does not count,
 * `@TutorTurtle\nplease` does not count; only when a half- or full-width space really
 * follows the name does it count.
 */
function mentionIndexAt(text: string, name: string): number {
  const needle = '@' + name
  if (!name || !text.includes(needle)) return -1
  let from = 0
  while (from <= text.length - needle.length) {
    const at = text.indexOf(needle, from)
    if (at < 0) return -1
    const after = text.charAt(at + needle.length)
    if (after && MENTION_SEPARATOR.test(after)) return at
    from = at + 1
  }
  return -1
}

/** Whether the body contains `@one of these names ` (trailing space strictly required) */
export function hasMentionOf(text: string, names: readonly string[]): boolean {
  return names.some((name) => name && mentionIndexAt(text, name) >= 0)
}

/**
 * Whether the group-chat body **@'s the user**: `@user ` is the stable convention; the
 * user's current display name is also accepted. This @ is not addressed to a role — it
 * only lets the user in the group see the conclusion; the host must not error on 'there
 * is an @ but no role resolved', nor fall back to the default assistant turtle.
 */
export function mentionsUserInGroup(text: string, userName?: string): boolean {
  if (hasMentionOf(text, ['user'])) return true
  const name = userName?.trim()
  return Boolean(name && mentionIndexAt(text, name) >= 0)
}

/** Roles directly @'d in the body (de-duplicated, in role roster order) */
export function mentionedRoleIdsOf(text: string, roles: MentionRole[]): AgentProfileId[] {
  const mentioned = new Set<AgentProfileId>()
  for (const role of roles) {
    if (hasMentionOf(text, role.names)) mentioned.add(role.id)
  }
  return roles.filter((role) => mentioned.has(role.id)).map((role) => role.id)
}

/**
 * The **first** role @ in the body.
 *
 * The first @ in the user's group-chat message is resolved by the host as the single
 * mention; remaining @s are only cc context. Here it is sorted by character position,
 * not roster order — in '@DesignerTurtle … @TutorTurtle' the mention is DesignerTurtle.
 */
export function firstMentionedRoleIdOf(text: string, roles: MentionRole[]): AgentProfileId | null {
  let first: { id: AgentProfileId; at: number } | null = null
  for (const role of roles) {
    for (const name of role.names) {
      if (!name) continue
      const at = mentionIndexAt(text, name)
      if (at < 0) continue
      if (!first || at < first.at) first = { id: role.id, at }
    }
  }
  return first?.id ?? null
}

/**
 * Group-chat @s are no longer limited in count: it only cc's the message into the
 * @'d one's context and does not activate a loop. Who is actually activated is decided
 * by the single mention (see firstMentionedRoleIdOf / chat.send.mention).
 */

/**
 * Self-@ in group chat is always rejected: it is not 'sending a note to oneself', but
 * the model writing the recipient wrong. Explicitly naming itself counts as a mistake,
 * and even when others are @'d at the same time it is not delivered — otherwise an
 * invalid @ stays in the message, and the recipient could mistake it for something to
 * answer back to the sender.
 */
export function groupSelfMentionError(
  ids: readonly AgentProfileId[],
  selfId: AgentProfileId,
  selfName: string,
): string | null {
  if (!ids.includes(selfId)) return null
  return `You cannot @ yourself (${selfName}) in group chat; mention another member, or state directly who should handle it.`
}

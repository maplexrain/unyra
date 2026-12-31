/**
 * Hand-drawn line icons for the group-chat surfaces: the roster's group badge (so group chats
 * read differently from a private agent chat at a glance), the goal marker for goal-bound
 * groups, the in-chat settings trigger, and the roster create / rename actions.
 */
interface GlyphProps {
  size?: number
  className?: string
}

export function GroupChatGlyph({ size = 12, className }: GlyphProps) {
  return (
    <svg
      data-group-chat-glyph
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="9" cy="8.2" r="3.1" />
      <path d="M3.2 19v-1.5a3.3 3.3 0 0 1 3.3-3.3h5a3.3 3.3 0 0 1 3.3 3.3V19" />
      <path d="M16.2 5.3a3.1 3.1 0 0 1 0 5.8" />
      <path d="M17.6 14.4a3.3 3.3 0 0 1 3.2 3.3V19" />
    </svg>
  )
}

/** Target marker shown after the group glyph when the group is bound to a learning goal. */
export function GoalGlyph({ size = 13, className }: GlyphProps) {
  return (
    <svg
      data-goal-glyph
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  )
}

export function GroupSettingsGlyph({ size = 18, className }: GlyphProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.1 13.6a7.8 7.8 0 0 0 0-3.2l1.6-1.1-1.9-3.3-1.8.8a7.7 7.7 0 0 0-2.7-1.6L14 3.2h-4l-.3 2a7.7 7.7 0 0 0-2.7 1.6l-1.8-.8-1.9 3.3 1.6 1.1a7.8 7.8 0 0 0 0 3.2l-1.6 1.1 1.9 3.3 1.8-.8a7.7 7.7 0 0 0 2.7 1.6l.3 2h4l.3-2a7.7 7.7 0 0 0 2.7-1.6l1.8.8 1.9-3.3-1.6-1.1Z" />
    </svg>
  )
}

export function EditGlyph({ size = 13, className }: GlyphProps) {
  return (
    <svg
      data-edit-glyph
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M4 20l4.2-1.1L19 8.1a2.1 2.1 0 0 0-3-3L5.1 15.8 4 20Z" />
      <path d="M14.5 6.6l3 3" />
    </svg>
  )
}

/** Roster create-goal action: a target with a small plus. */
export function CreateGoalGlyph({ size = 15, className }: GlyphProps) {
  return (
    <svg
      data-create-goal-glyph
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="11" cy="13" r="6.5" />
      <circle cx="11" cy="13" r="2.4" />
      <path d="M18.5 3.5v5M16 6h5" />
    </svg>
  )
}

/** Roster create-group action: a group of people with a small plus. */
export function CreateGroupGlyph({ size = 15, className }: GlyphProps) {
  return (
    <svg
      data-create-group-glyph
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="9.5" cy="9" r="3.1" />
      <path d="M3.5 19.5v-1.4a3.3 3.3 0 0 1 3.3-3.3h5.4a3.3 3.3 0 0 1 3.3 3.3v1.4" />
      <path d="M15.3 6.2a3.1 3.1 0 0 1 0 5.6" />
      <path d="M19 3.5v4.4M16.8 5.7h4.4" />
    </svg>
  )
}

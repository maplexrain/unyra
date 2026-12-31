/**
 * Hand-drawn line icons for the group-chat surfaces: the roster's group badge (so group chats
 * read differently from a private agent chat at a glance) and the in-chat settings trigger.
 */
export function GroupChatGlyph({
  size = 12,
  className,
}: {
  size?: number
  className?: string
}) {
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

export function GroupSettingsGlyph({
  size = 18,
  className,
}: {
  size?: number
  className?: string
}) {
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

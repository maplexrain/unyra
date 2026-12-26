/**
 * A free-form interactive message: HTML + optional JS rendered inside a sandboxed iframe.
 *
 * This is deliberately a payload on `ChannelMessage` rather than a second text body. `text`
 * remains the short, searchable, model-visible lead-in; `interactive` is the UI artifact and is
 * never spliced into model context.
 *
 * Everything here is plain data so it survives the channel JSON roundtrip. The renderer is
 * responsible for sandboxing, CSS compilation and the host bridge; persistence only validates
 * shape and caps size.
 */

export type ChannelInteractiveStatus = 'ready' | 'submitted' | 'cancelled'

export type ChannelInteractiveWidth = 'bubble' | 'wide'

/**
 * API exposure level. `read` opens the small read-only api facade (node / relay / setting
 * lookups) through the host bridge; `write` adds the narrow action surface a card needs to apply
 * a user's choice itself (`userInfo.setAvatar`, `message.upload` / `message.uploadUrl`);
 * `none` runs the card as a pure DOM widget.
 */
export type ChannelInteractiveAccess = 'none' | 'read' | 'write'

/** Routing origin captured at send time, so a later click cannot guess the wrong channel. */
export interface ChannelInteractiveOrigin {
  conversationId: string
  goalId?: string
  role?: string
  /** Channel the card was posted to; keeps a later submit's wake-up in the same conversation. */
  channel?: 'user' | 'group'
}

export interface ChannelInteractive {
  version: 1
  /** Card heading shown above the iframe. Longer than the 10-char channel `title`. */
  title: string
  /** Optional one-line lead-in below the heading. */
  description?: string
  /** HTML fragment. Scripts are forbidden here; behaviour belongs in `js`. */
  html: string
  /** Optional async function body with `{ root, api, message, signal }` in scope. */
  js?: string
  /** Initial height in CSS pixels (clamped by the renderer). */
  height?: number
  width?: ChannelInteractiveWidth
  access?: ChannelInteractiveAccess
  /**
   * Ask the runtime to park at its next hop boundary until the person submits or sends a
   * message. The tool call itself never blocks.
   */
  wait?: boolean
  /** Optional form state kept across reloads (`message.setState`). */
  state?: unknown
  status?: ChannelInteractiveStatus
  submittedAt?: number
  /** Small submitted result rendered as a receipt; not a second body. */
  result?: unknown
  origin?: ChannelInteractiveOrigin
  createdAt: number
}
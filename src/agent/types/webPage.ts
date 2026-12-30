/**
 * What this file owns: the `web` payload of a channel message — a browser page the agent opened
 * with `api.browser.open`.
 *
 * Split out of agent/types.ts (file-size gate). The shape is serialized into the channel log, so
 * every optional field has to stay backward compatible: an older message without `shot` /
 * `lastShot` / `handoff` must still render as a plain page card.
 */

/** A handing-over request: the agent stopped and asked the reader to act on the page. */
export interface ChannelWebHandoff {
  /** One line, shown above the description */
  title: string
  /** What the reader should do, step by step */
  description: string
  status: 'pending' | 'done' | 'cancelled'
  requestedAt: number
  settledAt?: number
}

/**
 * A browser page the agent opened, posted into the channel its runtime started from and
 * **persisted** there (unlike `agentSettings`, which is render-only).
 *
 * It carries no text and never enters the model context: the channel log keeps it so the reader
 * can see what the agent was looking at, hours later. While the browser instance is alive the
 * bubble is a real, interactive page pinned to the bottom of the list; once the instance dies
 * (tab closed, app restarted) it becomes ordinary history — a screenshot placeholder that can only
 * be reopened in a tab, never revived in place.
 */
export interface ChannelWebPage {
  url: string
  title?: string
  /** Live guest id; meaningless once the instance is gone */
  tabId?: string
  agentId?: string
  /** True while this card owns a live browser instance (set false when it dies) */
  alive?: boolean
  /** The page was moved out of the message into its document tab; `tabId` still points at that instance */
  inTab?: boolean
  /** Screenshot after load, used as the placeholder once the instance is gone */
  shot?: string
  /** Screenshot captured just before the instance closed (the last thing the agent saw) */
  lastShot?: string
  /**
   * When the page was closed. The card is ordered by this, not by `ts`: a page opened at message 2
   * and closed after message 3 belongs **after** 3 (the list reads 1, 3, 2). A live card is pinned
   * to the bottom regardless.
   */
  closedAt?: number
  /**
   * Where this page was opened from. Kept on the message so the control strip can route its
   * "you took / you returned" notes back into the conversation that is actually running the page
   * (the bubble itself may be read long after that turn ended).
   */
  conversationId?: string
  /** Role voice that owns the page (see AgentProfileId); used for the injected note's sender */
  role?: string
  /** Learning goal of a group page */
  goalId?: string
  /** The agent stopped and asked the reader to do something on this page. */
  handoff?: ChannelWebHandoff
}

/**
 * One tab in a render-only browser group message.
 *
 * Pages are still persisted one message per tab (see learn/web/webPageMessages), so closing one tab
 * can fall back to an ordinary historical card. The group only exists while two or more pages of
 * the same agent are alive: it lets the chat draw one browser card with embedded tabs instead of a
 * column of nearly identical canvases. Every tab keeps its own message id because handoff / control
 * still resolve through the real message.
 */
export interface ChannelWebTab {
  messageId: string
  page: ChannelWebPage
}
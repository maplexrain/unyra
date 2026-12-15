/**
 * Types shared by the message locate rail.
 *
 * Types only, no values: split out so MsgRail and AgentPanel can both reference it without
 * importing each other (that would form a cycle).
 */

/**
 * One point on the locate rail: one user message.
 *
 * The two positions each own their job: top is its pixel position in the conversation content
 * (used to judge 'which line is being read now', same coordinates as scroll position); y is its
 * pixel position in the rail (only about how nice to look at and easy to click).
 * The two are deliberately not bound together — why, see the note in measureAnchors.
 */
export interface MsgAnchor {
  id: string
  /** Preview text in the popover */
  text: string
  top: number
  y: number
  /** Hit area height: equal to the gap between adjacent points, so they meet top and bottom with no seam in between */
  h: number
}

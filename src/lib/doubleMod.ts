/**
 * In-host bus for double-press modifier keys (Shift / Control).
 *
 * Why this bus exists: these two interactions are not shortcuts — they aren't in
 * SHORTCUT_DEFS and have no chord string. Consumers (Vim command line, node universe
 * overlay) historically listened to `keydown` on window themselves and counted the gap
 * between two presses. That works while focus is inside the host; once focus enters the
 * built-in browser's <webview>, the bare Shift / Ctrl is eaten by the guest process and
 * the host gets no keydown at all — that's why 'double-press Shift / Ctrl does nothing in
 * web tabs', and the keys can't even reach the dispatch table (bare modifiers aren't
 * chords).
 *
 * So this opens a semantic entry point: whoever counts a genuine double modifier press
 * drops a result here. Two sources today:
 * - the host's own keyboard (the two consumers' existing window listeners, behavior
 *   unchanged);
 * - presses in web tabs counted by the guest preload and reported up (see countBareModifier
 *   in electron/guestPreload and the renderer's guestKeyBridge).
 *
 * Why not forward bare modifiers as keydown and let the old listeners count: the guest
 * sees every key in the page, and only it knows whether the user was typing a capital
 * between the two Shift presses. Sending bare modifiers over for the host to count would
 * cause false triggers like 'typing two capitals in a web search box → command panel
 * pops up for no reason'. Counting at the source and reporting only one boolean keeps
 * both sides correct.
 */
export type DoubleModKind = 'Shift' | 'Control'

const subscribers = new Map<DoubleModKind, Set<() => void>>()

/** Subscribe to 'a modifier was double-pressed'; returns an unsubscribe function (multiple consumers may subscribe at once) */
export function subscribeDoubleMod(kind: DoubleModKind, cb: () => void): () => void {
  let set = subscribers.get(kind)
  if (!set) {
    set = new Set()
    subscribers.set(kind, set)
  }
  set.add(cb)
  return () => {
    set?.delete(cb)
  }
}

/** Someone counted a double press of this modifier: notify all subscribers (consumers own idempotence and focus checks) */
export function fireDoubleMod(kind: DoubleModKind): void {
  const set = subscribers.get(kind)
  if (!set) return
  for (const cb of [...set]) {
    try {
      cb()
    } catch {
      // One consumer throwing must not take down another
    }
  }
}

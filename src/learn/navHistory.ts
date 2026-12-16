/**
 * Browse history: records the "order actually viewed by tab", for repeated Ctrl+B back.
 *
 * It is **not** resident.recent: that one is a most-recently-used table of "which tabs
 * should stay resident in the DOM" — deduplicated, only the latest 8 kept; switching
 * back and forth twice leaves only A/B. Using it as "previous page" bounces between two
 * pages. Here the full visit stack and cursor are kept: one back step moves the cursor one
 * slot, and another back can keep going forward.
 *
 * Rules match browser back:
 * - Re-registering the current page (switching back, host re-render) creates no new record;
 * - Opening a new tab from the middle of history truncates the old forward branch;
 * - Backing past a closed tab lands on the previous one still open;
 * - Capacity is capped; oldest records drop first.
 *
 * Pure functions come first (unit-testable); the small external state at the module bottom
 * is workspace-only.
 */

export const NAV_HISTORY_MAX = 50

export interface NavHistoryState {
  entries: readonly string[]
  /** Which entry of entries the cursor is on; -1 for an empty stack */
  cursor: number
}

export function createNavHistory(): NavHistoryState {
  return { entries: [], cursor: -1 }
}

/**
 * Register a visible tab once. Returns the new state; returns the original when the value
 * did not change, to avoid pointless notifications.
 */
export function recordNavVisit(
  state: NavHistoryState,
  id: string,
  cap: number = NAV_HISTORY_MAX,
): NavHistoryState {
  if (!id || cap <= 0) return cap <= 0 ? createNavHistory() : state
  if (state.entries[state.cursor] === id) return state
  // Exactly the next entry in history: this is "forward", do not truncate the later branch.
  if (state.entries[state.cursor + 1] === id) {
    return { ...state, cursor: state.cursor + 1 }
  }
  const entries = state.entries.slice(0, state.cursor + 1)
  entries.push(id)
  if (entries.length > cap) entries.splice(0, entries.length - cap)
  return { entries, cursor: entries.length - 1 }
}

/**
 * Find the most recent tab before the current page that is still open; null if none
 * (caller does nothing). When found, also return the new state with the cursor moved to
 * the target, so the next back step can keep going forward.
 */
export function navBackTarget(
  state: NavHistoryState,
  currentId: string | null,
  isOpen: (id: string) => boolean,
): { id: string; state: NavHistoryState } | null {
  if (!currentId || !state.entries.length) return null
  const found = state.entries.lastIndexOf(currentId)
  // The current page may not be registered yet (effect one beat late): search from the stack top, not from the entry before the cursor, so it is not missed.
  const cursor = found >= 0 ? found : state.entries.length
  for (let i = cursor - 1; i >= 0; i--) {
    const id = state.entries[i]
    if (id !== currentId && isOpen(id)) {
      return { id, state: { ...state, cursor: i } }
    }
  }
  return null
}

/* ---------- The workspace copy ---------- */

let current: NavHistoryState = createNavHistory()

export function recordTabVisit(id: string): void {
  current = recordNavVisit(current, id)
}

/** Back up and return the target tab id; null when no tab can be backed to. */
export function previousTabVisit(
  activeId: string | null,
  isOpen: (id: string) => boolean,
): string | null {
  const target = navBackTarget(current, activeId, isOpen)
  if (!target) return null
  current = target.state
  return target.id
}

export function readNavHistory(): NavHistoryState {
  return current
}

/** Test helper: clear browse history. */
export function __resetNavHistory(): void {
  current = createNavHistory()
}

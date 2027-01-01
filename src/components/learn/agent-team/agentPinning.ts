/**
 * Agent pinning management and pinned order (agentPinning)
 *
 * Core rules:
 * 1. No preset default pinning: any voice (including the assistant turtle) enters the
 *    pinned area only after the user manually pins it.
 * 2. The user may freely pin / unpin all voices (including external agents).
 * 3. Sorting strategy:
 *    - Pinned items always come before unpinned ones;
 *    - Within each of those two cohorts, items are ordered by their latest message time
 *      (newest first) when the caller provides `timeOf`;
 *    - Entries with the same time (including entries without any message yet) keep the
 *      fixed fallback order: built-in voices by AGENT_ROSTER_ORDER, external agents after
 *      built-ins in creation order.
 */

import { AGENT_ROSTER_ORDER } from './agentRoster'
import type { AgentTeamMode } from './conversationList'

// v2: legacy keys carry the historical 'assistant turtle pinned by default' value; after the key change it is no longer inherited as a user preference.
const PINNED_STORAGE_KEY = 'moji:agent-team:pinned:v2'

/** Legacy API kept: currently there is no 'non-unpinnable' voice */
export const LOCKED_PINNED_AGENTS: readonly AgentTeamMode[] = []

/** Check whether a voice is non-unpinnable (currently always false) */
export function isPinLocked(_agentId: AgentTeamMode): boolean {
  return false
}

/** Read the current pinned voice set from persistent storage (default empty; all decided by the user) */
export function loadPinnedAgents(): Set<AgentTeamMode> {
  const set = new Set<AgentTeamMode>()
  try {
    const raw = localStorage.getItem(PINNED_STORAGE_KEY)
    if (raw) {
      const arr = JSON.parse(raw) as string[]
      if (Array.isArray(arr)) {
        for (const item of arr) {
          // External agent ids are not in the built-in roster, but pinning is allowed too; only empty strings are excluded
          if (typeof item === 'string' && item.trim()) {
            set.add(item as AgentTeamMode)
          }
        }
      }
    }
  } catch {
    // Ignore exceptions and use the default set
  }
  return set
}

/** Save the pinned voice set to persistent storage */
export function savePinnedAgents(pinned: Set<AgentTeamMode>): void {
  try {
    const arr = Array.from(pinned)
    localStorage.setItem(PINNED_STORAGE_KEY, JSON.stringify(arr))
  } catch {
    // Ignore exceptions
  }
}

/** Toggle a voice's pinned state */
export function toggleAgentPin(
  current: Set<AgentTeamMode>,
  agentId: AgentTeamMode,
): Set<AgentTeamMode> {
  const next = new Set<AgentTeamMode>(current)
  if (next.has(agentId)) {
    next.delete(agentId)
  } else {
    next.add(agentId)
  }
  savePinnedAgents(next)
  return next
}

/**
 * Sort the voice roster by [pinned first + latest message time desc + fixed fallback order].
 *
 * Pinned agents stay above unpinned agents; inside each cohort the caller's `timeOf`
 * value decides the order (latest message first). Equal times — and entries with no
 * message time — fall back to the original fixed roster order.
 *
 * @param items voice list to sort (built-ins first, externals after in creation order)
 * @param pinnedSet current pinned voice set
 * @param timeOf optional per-item timestamp used for sorting (e.g. latest message time)
 */
export function sortAgentsByPinAndOrder<T extends { id: AgentTeamMode }>(
  items: T[],
  pinnedSet: Set<AgentTeamMode>,
  timeOf?: (item: T) => number,
): T[] {
  return [...items].sort((a, b) => {
    const pinA = pinnedSet.has(a.id)
    const pinB = pinnedSet.has(b.id)

    // 1. Pinned items ahead of unpinned ones
    if (pinA && !pinB) return -1
    if (!pinA && pinB) return 1

    // 2. Latest message first within the same pinned cohort
    if (timeOf) {
      const timeA = timeOf(a)
      const timeB = timeOf(b)
      if (timeA !== timeB) return timeB - timeA
    }

    // 3. Fixed fallback order: built-ins before externals, built-ins by registry order
    const idxA = AGENT_ROSTER_ORDER.indexOf(a.id)
    const idxB = AGENT_ROSTER_ORDER.indexOf(b.id)
    const builtinA = idxA >= 0
    const builtinB = idxB >= 0
    if (builtinA !== builtinB) return builtinA ? -1 : 1
    if (builtinA) return idxA - idxB

    // 4. External agents keep input order among themselves (stable sort; earlier creation on top)
    return 0
  })
}

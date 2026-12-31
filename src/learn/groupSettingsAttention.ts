/**
 * Request to open a group chat's settings drawer from outside the chat pane (for example,
 * clicking the group avatar in the agent roster). A pending request survives goal/tab
 * navigation until the matching group's chat header mounts and consumes it.
 */
export interface GroupSettingsOpenRequest {
  groupId: string
  /** Clicking the same avatar twice in a row must still re-trigger. */
  nonce: number
}

let pending: GroupSettingsOpenRequest | null = null
let seq = 0
const listeners = new Set<(req: GroupSettingsOpenRequest) => void>()

export function requestOpenGroupSettings(groupId: string): void {
  pending = { groupId, nonce: ++seq }
  for (const fn of listeners) fn(pending)
}

export function subscribeOpenGroupSettings(
  fn: (req: GroupSettingsOpenRequest) => void,
): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function consumeOpenGroupSettings(
  groupId: string | undefined,
): GroupSettingsOpenRequest | null {
  if (!pending || !groupId || pending.groupId !== groupId) return null
  const req = pending
  pending = null
  return req
}

/**
 * Stable gateway session keys for prompt-cache affinity.
 *
 * WorkBuddy (behind Magpie + the opencode-workbuddy-auth plugin) partitions its prompt cache by
 * `X-Conversation-ID`. When a request names a Magpie session (`X-Magpie-Session`), the plugin
 * derives that id from the session; otherwise it falls back to the **first user message** of the
 * chat. A work's first user message is `[dispatchedAt ...]` + the task body, so every new work
 * gets a brand-new conversation id: its static `system + tools` prefix misses the provider cache
 * on the first hop, and only the second hop of the same run hits (same first user message).
 *
 * The two helpers below pin the session identity:
 * - work: one key per agent entity (`roleId` / external agent id), shared by every work that
 *   agent dispatches. The work layer's system + tools prefix is byte-identical across those
 *   works, so a new work's first hop can reuse the prefix warmed by earlier works.
 * - role: one key per agent entity + role conversation. Keeps the native one-conversation-one-
 *   session semantics, while staying stable across turns and compaction (after compaction the
 *   first user message becomes the summary, which would otherwise change the derived id).
 *
 * Role and work keys live in separate namespaces so the two different system prefixes never
 * compete for the same conversation slot.
 *
 * The key travels in `X-Magpie-Session`: Magpie reads it, hands it to provider plugins as the
 * request session, and strips it before forwarding upstream (MAGPIE_ONLY headers). Gateways that
 * do not know the header simply ignore it. The plugin clips session ids to 128 chars; we clip at
 * the same limit here.
 */
export const MAGPIE_SESSION_HEADER = 'X-Magpie-Session'

/** Same cap the Magpie/WorkBuddy plugin applies to session ids. */
export const MAX_SESSION_LENGTH = 128

function clip(session: string): string {
  return session.slice(0, MAX_SESSION_LENGTH)
}

/** Session key for one role conversation (stable across its turns and compaction). */
export function roleCacheSession(agentId: string, conversationId: string): string {
  return clip(`unyra:role:${agentId}:${conversationId}`)
}

/** Session key shared by all works dispatched by one agent entity. */
export function workCacheSession(agentId: string): string {
  return clip(`unyra:work:${agentId}`)
}

/** Request-header fragment for a cache session; empty when no session is given. */
export function gatewaySessionHeaders(session?: string): Record<string, string> {
  const id = session?.trim()
  if (!id) return {}
  return { [MAGPIE_SESSION_HEADER]: clip(id) }
}
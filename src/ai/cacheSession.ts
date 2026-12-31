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

function sessionHash(value: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ code, 0x85ebca6b) >>> 0
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')
}

/**
 * HTTP header values only accept ASCII (Latin-1) characters. External agents may use non-ASCII
 * ids (e.g. Chinese names), and their conversation ids embed that id; passing those straight into
 * `X-Magpie-Session` makes Node/Electron reject the request with ERR_INVALID_CHAR. Keep printable
 * ASCII keys as-is (preserving readable deterministic keys) and replace anything else with a
 * stable ASCII hash so cache affinity still works.
 */
export function headerSafeSession(session: string): string {
  const id = clip(session)
  if (/^[\x20-\x7e]*$/.test(id)) return id
  return `unyra:h:${sessionHash(session)}`
}

/** Session key for one role conversation (stable across its turns and compaction). */
export function roleCacheSession(agentId: string, conversationId: string): string {
  return headerSafeSession(`unyra:role:${agentId}:${conversationId}`)
}

/** Session key shared by all works dispatched by one agent entity. */
export function workCacheSession(agentId: string): string {
  return headerSafeSession(`unyra:work:${agentId}`)
}

/** Request-header fragment for a cache session; empty when no session is given. */
export function gatewaySessionHeaders(session?: string): Record<string, string> {
  const id = session?.trim()
  if (!id) return {}
  return { [MAGPIE_SESSION_HEADER]: headerSafeSession(id) }
}
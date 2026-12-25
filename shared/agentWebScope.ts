/**
 * Naming rules for an agent's browser scope.
 *
 * Every page tab an agent opens lives in its own persistent partition: `persist:agent-{agent id}`.
 * That is fully isolated from the user's built-in browser (`persist:web`), and from other agents —
 * logins, cookies and cache never leak across.
 *
 * The agent id is the scope identifier: the same agent's tabs share one scope across target A /
 * target B and across conversations; a different agent gets a different one.
 *
 * The directory-name rules (isSafeAgentId in agent/agentPaths) guarantee ids of letters, digits,
 * underscores and dashes only, but legacy data and external tooling can still smuggle in odd
 * characters, so a second allowlist pass happens here and empty or over-long ids are rejected: a
 * partition name is an internal string and must not become an arbitrary path or scope.
 */
export const AGENT_WEB_PARTITION_PREFIX = 'persist:agent-'
const SAFE_SCOPE_RE = /^[A-Za-z0-9_-]{1,64}$/

export function isSafeAgentBrowserScope(agentId: string): boolean {
  return SAFE_SCOPE_RE.test(agentId)
}

/** agent id → its dedicated persistent partition; invalid ids throw instead of falling back to the user partition. */
export function agentWebPartition(agentId: string): string {
  if (!isSafeAgentBrowserScope(agentId)) {
    throw new Error('Invalid agent id; a dedicated browser scope cannot be established: ' + agentId)
  }
  return AGENT_WEB_PARTITION_PREFIX + agentId
}

/** Partition name → agent id (main-process validation / tests) */
export function agentIdFromWebPartition(partition: string): string | null {
  if (!partition.startsWith(AGENT_WEB_PARTITION_PREFIX)) return null
  const id = partition.slice(AGENT_WEB_PARTITION_PREFIX.length)
  return isSafeAgentBrowserScope(id) ? id : null
}

export function isAgentWebPartition(partition: string): boolean {
  return agentIdFromWebPartition(partition) !== null
}

/**
 * Each agent's MCP server list: `users/{uid}/agents/{id}/mcp.json`.
 *
 * Decoupled from the profile (per the user's 2026-12-03 change): it no longer lives under
 * `setting.yaml` profiles, but as one json file per agent — editable in an external editor,
 * generatable by other scripts, and reachable straight along the `mcp` path in `pathlist`.
 * File shape:
 *
 * ```json
 * { "servers": [ { "id": "fs", "transport": "stdio", "command": "npx", "args": ["-y", "…"] } ] }
 * ```
 *
 * A bare array is also accepted (handy for legacy hand-writing). What is read in always goes
 * through `normalizeMcpServers`: dedupe ids, drop shells with no command / no URL — better one
 * server short than leaving one that cannot run.
 *
 * Caching follows the same scheme as the prompt file library: disk is the single source of
 * truth, the whole file is read into memory on boot / settings refresh, and the sandbox and
 * prompt take the cache **synchronously** (needed every round, cannot wait on IO).
 */
import { listUserDir, readUserText, writeUserText } from '../lib/storage'
import { AGENTS_DIR, agentMcpConfigPathOf, isSafeAgentId } from './agentPaths'
import { normalizeMcpServers, type McpServerConfig } from '../../shared/ipc/mcp'

let configs = new Map<string, McpServerConfig[]>()
const listeners = new Set<() => void>()
let revision = 0
let hydrateEpoch = 0

function emit(): void {
  revision += 1
  for (const listener of listeners) listener()
}

export function subscribeMcpConfig(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Version number: used as the snapshot for React's useSyncExternalStore (the Map itself is not comparable) */
export function mcpConfigRevision(): number {
  return revision
}

/** Synchronously read one agent's servers (not hydrated / no file = empty array) */
export function mcpServersOf(agentId: string): McpServerConfig[] {
  return configs.get(agentId) ?? []
}

/** Parse mcp.json text: bad JSON or wrong shape both fall back to an empty array (no throw, no guessing) */
function parseConfigText(text: string | null): McpServerConfig[] {
  if (!text || !text.trim()) return []
  try {
    const raw = JSON.parse(text) as unknown
    const list = Array.isArray(raw) ? raw : (raw as { servers?: unknown })?.servers
    return normalizeMcpServers(list)
  } catch {
    return []
  }
}

/** Re-read one agent's mcp.json (called after the settings page saves / after the user hand-edits it) */
export async function reloadMcpConfig(agentId: string): Promise<McpServerConfig[]> {
  if (!isSafeAgentId(agentId)) return []
  const servers = parseConfigText(await readUserText(agentMcpConfigPathOf(agentId)))
  configs.set(agentId, servers)
  emit()
  return servers
}

/**
 * Persist: write back `{ servers: [...] }` after normalization.
 * An empty list is written too (keep the file, so next time the user still sees "configured
 * here, now empty").
 */
export async function saveMcpConfig(
  agentId: string,
  servers: McpServerConfig[],
): Promise<{ ok: boolean; servers: McpServerConfig[]; error?: string }> {
  if (!isSafeAgentId(agentId)) return { ok: false, servers: [], error: 'Unsafe agent id' }
  const next = normalizeMcpServers(servers)
  const text = `${JSON.stringify({ servers: next }, null, 2)}\n`
  const written = await writeUserText(agentMcpConfigPathOf(agentId), text)
  if (!written) return { ok: false, servers: next, error: 'Failed to write mcp.json' }
  configs.set(agentId, next)
  emit()
  return { ok: true, servers: next }
}

/** Full scan: called on boot and on user switch; read each agent's mcp.json under the agents directory one by one, missing ones count as an empty list */
export async function hydrateMcpConfig(uid: string | null): Promise<void> {
  hydrateEpoch++
  const epoch = hydrateEpoch
  configs = new Map()
  emit()
  if (!uid) return
  const agentEntries = (await listUserDir(AGENTS_DIR)).filter((entry) => entry.dir && isSafeAgentId(entry.name))
  const loaded = await Promise.all(
    agentEntries.map(async (entry) => {
      const servers = parseConfigText(await readUserText(agentMcpConfigPathOf(entry.name)))
      return [entry.name, servers] as const
    }),
  )
  // A concurrent scan only recognizes the last round: a late-returning older round must not overwrite the newer result
  if (epoch !== hydrateEpoch) return
  configs = new Map(loaded)
  emit()
}

/** Fallback: create an empty mcp.json for this directory (used when the settings page first opens, so the user is not left wondering where the file is) */
export async function ensureMcpConfig(agentId: string): Promise<McpServerConfig[]> {
  const cached = configs.get(agentId)
  if (cached) return cached
  return reloadMcpConfig(agentId)
}

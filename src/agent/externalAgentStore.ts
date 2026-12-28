/**
 * External agent library: `users/{uid}/agents/{agent-id}/` is the single source of truth.
 *
 * The directory name is the agent id; `agent.json` stores standalone config (name / bio /
 * avatar), `prompts/` stores this agent's dedicated prompts, and `assets/` stores static
 * resources such as the avatar. This module only handles directory and config create / read /
 * update; runtime wiring (roster / session / prompt assembly) is handled elsewhere.
 */
import { listUserDir, mkdirUserPath, onUserTextWritten, readUserText, removeUserPath, userAbsPath, writeUserText } from '../lib/storage'
import { onLocalFileWritten } from '../lib/localFiles'
import {
  AGENTS_DIR,
  agentAssetsDirOf,
  agentConfigPathOf,
  agentDirOf,
  agentPromptsDirOf,
  isSafeAgentId,
  safeAgentDirName,
} from './agentPaths'

export interface ExternalAgentConfig {
  id: string
  name: string
  /** One-line bio */
  bio?: string
  /** Avatar: relative path under assets/, e.g. `assets/avatar.png` */
  avatar?: string
  createdAt?: number
  updatedAt?: number
}

/** Ids occupied by the built-in team and retired role ids are not allowed for external agents (legacy config may still hold researcher / fixer / dispatcher) */
const RESERVED_IDS = new Set([
  'tutor', 'examiner', 'designer',
  'dispatcher', 'researcher', 'fixer',
])

let agents: ExternalAgentConfig[] = []
const listeners = new Set<() => void>()
let hydrateEpoch = 0

function emit() {
  for (const listener of listeners) listener()
}

export function subscribeExternalAgents(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getExternalAgents(): ExternalAgentConfig[] {
  return agents
}

export function externalAgentAvatarPath(id: string, avatar: string | undefined): string | null {
  const rel = externalAgentAvatarRel(id, avatar)
  return rel ? userAbsPath(rel) : null
}

/** Avatar path relative to the user data root: `agents/<id>/assets/...` (AgentAvatarGlyph reads this directly) */
export function externalAgentAvatarRel(id: string, avatar: string | undefined): string | null {
  if (!avatar?.trim() || !isSafeAgentId(id)) return null
  const rel = avatar.trim().replace(/^\/+/, '')
  if (rel.includes('..')) return null
  return rel.startsWith(`${AGENTS_DIR}/`) ? rel : `${agentDirOf(id)}/${rel}`
}

async function readConfig(id: string): Promise<ExternalAgentConfig | null> {
  const raw = await readUserText(agentConfigPathOf(id))
  if (raw == null) return null
  try {
    const parsed = JSON.parse(raw) as Partial<ExternalAgentConfig>
    const name = typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim().slice(0, 80) : id
    return {
      id,
      name,
      ...(typeof parsed.bio === 'string' && parsed.bio.trim() ? { bio: parsed.bio.trim().slice(0, 200) } : {}),
      ...(typeof parsed.avatar === 'string' && parsed.avatar.trim() ? { avatar: parsed.avatar.trim() } : {}),
      ...(typeof parsed.createdAt === 'number' ? { createdAt: parsed.createdAt } : {}),
      ...(typeof parsed.updatedAt === 'number' ? { updatedAt: parsed.updatedAt } : {}),
    }
  } catch {
    return null
  }
}

async function scanExternalAgents(): Promise<ExternalAgentConfig[]> {
  const entries = (await listUserDir(AGENTS_DIR)).filter((entry) => entry.dir && isSafeAgentId(entry.name))
  const loaded = await Promise.all(entries.map((entry) => readConfig(entry.name)))
  return loaded
    .filter((agent): agent is ExternalAgentConfig => Boolean(agent))
    .sort(
      (a, b) =>
        (a.createdAt ?? 0) - (b.createdAt ?? 0) ||
        a.id.localeCompare(b.id, 'zh-Hans-CN'),
    )
}

export async function refreshExternalAgents(): Promise<void> {
  const epoch = ++hydrateEpoch
  const next = await scanExternalAgents()
  if (epoch !== hydrateEpoch) return
  agents = next
  emit()
}

export async function hydrateExternalAgents(uid: string | null): Promise<void> {
  hydrateEpoch++
  agents = []
  emit()
  if (!uid) return
  await refreshExternalAgents()
}

async function createExternalAgentOnce(rawName: string): Promise<ExternalAgentConfig | null> {
  await mkdirUserPath(AGENTS_DIR)
  const base = safeAgentDirName(rawName)
  const existing = new Set((await listUserDir(AGENTS_DIR)).filter((e) => e.dir).map((e) => e.name.toLowerCase()))
  let id = base
  let seq = 2
  while (existing.has(id.toLowerCase()) || RESERVED_IDS.has(id)) {
    id = `${base}-${seq}`
    seq += 1
  }
  if (!isSafeAgentId(id)) return null

  const now = Date.now()
  const config: ExternalAgentConfig = { id, name: rawName.trim().slice(0, 80) || id, createdAt: now, updatedAt: now }
  const body = { name: config.name, createdAt: now, updatedAt: now }
  // Create the three directories first: even if the user has not dropped in an avatar / prompt yet, the directory contract stays stable
  await mkdirUserPath(agentPromptsDirOf(id))
  await mkdirUserPath(agentAssetsDirOf(id))
  if (!(await writeUserText(agentConfigPathOf(id), `${JSON.stringify(body, null, 2)}\n`))) return null
  await refreshExternalAgents()
  return agents.find((agent) => agent.id === id) ?? null
}

/**
 * Creation serialization: if two creations happen in the same beat (double-click / repeated
 * menu trigger), the second must wait for the first to persist the directory and id placeholder
 * before scanning; otherwise both see "the id is not taken yet" and race to the same
 * directory name.
 */
let createTail: Promise<void> = Promise.resolve()

export function createExternalAgent(rawName: string): Promise<ExternalAgentConfig | null> {
  const run = createTail.then(() => createExternalAgentOnce(rawName))
  createTail = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

/**
 * Delete one external agent: remove the whole directory (agent.json / prompts/ / assets/
 * cleared together), then rescan the roster. Built-in ids and invalid ids are always rejected,
 * to avoid deleting other directories under users/.
 */
export async function deleteExternalAgent(id: string): Promise<boolean> {
  if (!isSafeAgentId(id) || RESERVED_IDS.has(id)) return false
  const removed = await removeUserPath(agentDirOf(id))
  if (!removed) return false
  await refreshExternalAgents()
  return true
}

export async function updateExternalAgent(
  id: string,
  patch: Partial<Pick<ExternalAgentConfig, 'name' | 'bio' | 'avatar'>>,
): Promise<boolean> {
  if (!isSafeAgentId(id)) return false
  const current = (await readConfig(id)) ?? { id, name: id }
  const next: ExternalAgentConfig = {
    ...current,
    ...(patch.name !== undefined ? { name: patch.name.trim().slice(0, 80) || id } : {}),
    ...(patch.bio !== undefined ? (patch.bio.trim() ? { bio: patch.bio.trim().slice(0, 200) } : { bio: undefined }) : {}),
    ...(patch.avatar !== undefined ? (patch.avatar.trim() ? { avatar: patch.avatar.trim() } : { avatar: undefined }) : {}),
    updatedAt: Date.now(),
  }
  // Keep the other fields the user hand-wrote in agent.json; only overwrite the ones the settings page owns
  let extra: Record<string, unknown> = {}
  try {
    const raw = await readUserText(agentConfigPathOf(id))
    const parsed = raw ? (JSON.parse(raw) as unknown) : null
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) extra = parsed as Record<string, unknown>
  } catch {
    // On bad JSON, rewrite the known fields wholesale, so the config at least returns to a usable state
  }
  const body = {
    ...extra,
    name: next.name,
    ...(next.bio ? { bio: next.bio } : { bio: undefined }),
    ...(next.avatar ? { avatar: next.avatar } : { avatar: undefined }),
    ...(next.createdAt ? { createdAt: next.createdAt } : {}),
    updatedAt: next.updatedAt,
  }
  if (!(await writeUserText(agentConfigPathOf(id), `${JSON.stringify(body, null, 2)}\n`))) return false
  await refreshExternalAgents()
  return true
}

// The user edits agent.json directly / drops an avatar into assets: rescan after writing, so the settings page sees the latest config
onUserTextWritten((rel) => {
  if (/^agents\/[^/]+\/agent\.json$/i.test(rel)) void refreshExternalAgents()
})

onLocalFileWritten((path) => {
  const root = userAbsPath(AGENTS_DIR)
  if (!root) return
  const norm = (value: string) => value.replace(/\\/g, '/').toLowerCase()
  const p = norm(path)
  if (p.startsWith(`${norm(root)}/`) && /\/agent\.json$/i.test(p)) void refreshExternalAgents()
})

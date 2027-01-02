/**
 * External agent library: `users/{uid}/agents/{agent-id}/` is the single source of truth.
 *
 * The directory name is the agent id; `agent.json` stores the complete declarative config
 * (identity, base role, model, strategies, API additions, workflows, exclusive prompts, and the
 * agent's own prompt file order/disable lists), while `prompts/`, `skills/`, `mcp.json` and
 * `assets/` live beside it in the same directory. Nothing about an external agent is persisted
 * in setting.yaml.
 *
 * Legacy data (external profile / promptFiles entries left in setting.yaml) is migrated once
 * during hydrate: profile fields win over identity fields in agent.json (the old runtime read
 * profile first), shared prompt references are copied into the agent directory, and the legacy
 * entries are removed from setting.yaml.
 */
import { listUserDir, mkdirUserPath, onUserTextWritten, readUserText, removeUserPath, userAbsPath, writeUserText } from '../lib/storage'
import { onLocalFileWritten } from '../lib/localFiles'
import { readUserSettings, writeUserSettings } from '../lib/userSettings'
import {
  AGENTS_DIR,
  agentAssetsDirOf,
  agentConfigPathOf,
  agentDirOf,
  agentPromptsDirOf,
  COMMON_PROMPTS_DIR,
  isSafeAgentId,
  safeAgentDirName,
} from './agentPaths'
import {
  EXTERNAL_AGENT_CONFIG_VERSION,
  buildExternalAgentProfile,
  normalizeAgentProfileRecord,
  normalizeExternalAgentConfig,
  normalizeExternalAvatar,
  normalizeExternalPromptFiles,
  type ExternalPromptFileConfig,
  type StoredExternalAgentConfig,
} from './agentConfig'
import type { AgentProfile } from './agentProfile'
import type { PromptFileOrder, PromptFileSettings } from './promptFiles'
import { agentPromptFileIdOf } from './promptFileStore'
import { AGENT_ROLE_IDS } from './agentSchema'

export interface ExternalAgentConfig extends StoredExternalAgentConfig {
  id: string
  /** Runtime profile view derived from the directory manifest; rebuilt on every change. */
  profile?: AgentProfile
}

/** Resolve the runtime profile of an external record (tolerates lightweight test/legacy records). */
export function externalAgentProfileOf(agent: ExternalAgentConfig): AgentProfile {
  return agent.profile ?? buildExternalAgentProfile(agent)
}

/** Ids occupied by the built-in team and retired role ids are not allowed for external agents (legacy config may still hold researcher / fixer / dispatcher) */
const RESERVED_IDS = new Set([
  'tutor', 'examiner', 'designer', 'creator',
  'dispatcher', 'researcher', 'fixer',
])

let agents: ExternalAgentConfig[] = []
const listeners = new Set<() => void>()
let hydrateEpoch = 0
let revision = 0
const writeTails = new Map<string, Promise<boolean>>()
const selfWrites = new Set<string>()

function emit(): void {
  revision += 1
  for (const listener of [...listeners]) listener()
}

export function externalAgentRevision(): number {
  return revision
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

function recordFromStored(id: string, stored: StoredExternalAgentConfig): ExternalAgentConfig {
  return {
    ...stored,
    id,
    profile: buildExternalAgentProfile(stored),
  }
}

function storedFromRecord(record: ExternalAgentConfig): StoredExternalAgentConfig {
  const { id: _id, profile: _profile, ...stored } = record
  return stored
}

async function readConfig(id: string): Promise<ExternalAgentConfig | null> {
  const raw = await readUserText(agentConfigPathOf(id))
  if (raw == null) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return recordFromStored(id, normalizeExternalAgentConfig(parsed, id))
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

/** Serialize writes per agent and suppress the self-write watcher while our own commit lands. */
function writeRecord(id: string, record: ExternalAgentConfig): Promise<boolean> {
  const text = `${JSON.stringify(storedFromRecord(record), null, 2)}\n`
  const prev = writeTails.get(id) ?? Promise.resolve(true)
  const run = prev
    .catch(() => false)
    .then(async () => {
      selfWrites.add(id)
      try {
        return await writeUserText(agentConfigPathOf(id), text)
      } finally {
        selfWrites.delete(id)
      }
    })
  writeTails.set(id, run)
  void run.finally(() => {
    if (writeTails.get(id) === run) writeTails.delete(id)
  })
  return run
}

/** Wait for queued agent.json writes (useful after optimistic UI changes / in tests). */
export async function flushExternalAgentWrites(): Promise<void> {
  await Promise.all([...writeTails.values()].map((p) => p.catch(() => false)))
}

function replaceRecord(record: ExternalAgentConfig): void {
  agents = agents.map((agent) => (agent.id === record.id ? record : agent))
  emit()
}

/* ---------- legacy migration ---------- */

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

async function copySharedPromptIntoAgent(agentId: string, fileName: string): Promise<string | null> {
  const raw = fileName.trim()
  if (!raw || raw === '.' || raw === '..' || raw.startsWith('.') || /[\\/]/.test(raw) || raw.includes('..')) return null
  if (!/\.(md|xml)$/i.test(raw)) return null
  const shared = await readUserText(`${COMMON_PROMPTS_DIR}/${raw}`)
  if (shared == null) return null
  const dir = agentPromptsDirOf(agentId)
  await mkdirUserPath(dir)
  const existing = (await listUserDir(dir))
    .filter((entry) => !entry.dir && !entry.name.startsWith('.') && /\.(md|xml)$/i.test(entry.name))
    .map((entry) => entry.name)
  const same = existing.find((name) => name.toLowerCase() === raw.toLowerCase())
  if (same) {
    const current = await readUserText(`${dir}/${same}`)
    if (current === shared) return same
  }
  let target = raw
  let seq = 2
  const occupied = new Set(existing.map((name) => name.toLowerCase()))
  while (occupied.has(target.toLowerCase())) {
    target = `${raw.replace(/\.(md|xml)$/i, '')}-${seq}${/\.([a-zA-Z0-9]+)$/.exec(raw)?.[0] ?? '.xml'}`
    seq += 1
  }
  const written = await writeUserText(`${dir}/${target}`, shared)
  return written ? target : null
}

async function convertLegacyPromptIds(agentId: string, list: unknown): Promise<string[]> {
  if (!Array.isArray(list)) return []
  const out: string[] = []
  for (const item of list) {
    if (typeof item !== 'string') continue
    const value = item.trim()
    if (!value) continue
    let fileName: string | null = null
    if (value.startsWith(`agent:${agentId}:`)) {
      fileName = value.slice(`agent:${agentId}:`.length)
    } else if (value.startsWith('ext:')) {
      fileName = await copySharedPromptIntoAgent(agentId, value.slice(4))
    } else if (!value.includes(':')) {
      fileName = value
    }
    if (fileName && /\.(md|xml)$/i.test(fileName) && !fileName.includes('/') && !fileName.includes('\\') && !fileName.includes('..')) {
      if (!out.includes(fileName)) out.push(fileName)
    }
  }
  return out
}

async function migrateLegacyPromptFiles(
  agentId: string,
  legacyEntry: { order?: unknown; disabled?: unknown } | undefined,
  dirConfig: StoredExternalAgentConfig,
): Promise<ExternalPromptFileConfig | undefined> {
  if (!legacyEntry) return dirConfig.promptFiles
  const legacyOrder = isPlainRecord(legacyEntry.order) ? legacyEntry.order : undefined
  const legacyDisabled = isPlainRecord(legacyEntry.disabled) ? legacyEntry.disabled : undefined
  if (!legacyOrder && !legacyDisabled) return dirConfig.promptFiles
  const order: PromptFileOrder = {}
  const disabled: PromptFileOrder = {}
  if (legacyOrder) {
    const role = await convertLegacyPromptIds(agentId, legacyOrder.role)
    const work = await convertLegacyPromptIds(agentId, legacyOrder.work)
    if (role.length) order.role = role
    if (work.length) order.work = work
  }
  if (legacyDisabled) {
    const role = await convertLegacyPromptIds(agentId, legacyDisabled.role)
    const work = await convertLegacyPromptIds(agentId, legacyDisabled.work)
    if (role.length) disabled.role = role
    if (work.length) disabled.work = work
  }
  return normalizeExternalPromptFiles({ order, disabled }, agentId) ?? dirConfig.promptFiles
}

async function migrateLegacySettings(): Promise<void> {
  const rawAgent = readUserSettings('agent')
  if (!isPlainRecord(rawAgent)) return
  const slice = rawAgent as {
    profiles?: unknown
    promptFiles?: { order?: Record<string, unknown>; disabled?: Record<string, unknown> } | unknown
  }
  const rawProfiles = isPlainRecord(slice.profiles) ? slice.profiles : undefined
  const rawPromptFiles = isPlainRecord(slice.promptFiles) ? slice.promptFiles : undefined
  const rawOrder = isPlainRecord(rawPromptFiles?.order) ? rawPromptFiles.order : undefined
  const rawDisabled = isPlainRecord(rawPromptFiles?.disabled) ? rawPromptFiles.disabled : undefined
  const builtinIds = new Set<string>(AGENT_ROLE_IDS)

  const dirEntries = (await listUserDir(AGENTS_DIR)).filter((entry) => entry.dir && isSafeAgentId(entry.name))
  for (const entry of dirEntries) {
    const id = entry.name
    const rawText = await readUserText(agentConfigPathOf(id))
    if (rawText == null) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(rawText)
    } catch {
      continue
    }
    if (!isPlainRecord(parsed)) continue
    const dirConfig = normalizeExternalAgentConfig(parsed, id)
    const legacyProfileRaw = rawProfiles?.[id]
    const legacyProfile = isPlainRecord(legacyProfileRaw) ? normalizeAgentProfileRecord(legacyProfileRaw) : null
    const legacyPromptEntry =
      isPlainRecord(rawOrder?.[id]) || isPlainRecord(rawDisabled?.[id])
        ? {
            order: isPlainRecord(rawOrder?.[id]) ? rawOrder[id] : undefined,
            disabled: isPlainRecord(rawDisabled?.[id]) ? rawDisabled[id] : undefined,
          }
        : undefined
    const legacyPromptFiles = await migrateLegacyPromptFiles(id, legacyPromptEntry, dirConfig)
    const needsMigration =
      parsed.schemaVersion !== EXTERNAL_AGENT_CONFIG_VERSION ||
      legacyProfile !== null ||
      legacyPromptEntry !== undefined
    if (!needsMigration) continue

    const chosenName = legacyProfile?.name?.trim().slice(0, 80) || dirConfig.name
    const chosenBio = legacyProfile?.bio?.trim().slice(0, 200) || dirConfig.bio
    const chosenAvatar = legacyProfile?.avatar || dirConfig.avatar
    const mergedRaw: Record<string, unknown> = {
      ...dirConfig,
      ...(legacyProfile ?? {}),
      name: chosenName,
      ...(chosenBio ? { bio: chosenBio } : { bio: undefined }),
      ...(chosenAvatar ? { avatar: chosenAvatar } : { avatar: undefined }),
      promptFiles: legacyPromptFiles,
      createdAt: dirConfig.createdAt,
      updatedAt: dirConfig.updatedAt ?? Date.now(),
    }
    const merged = normalizeExternalAgentConfig(mergedRaw, id)
    const record = recordFromStored(id, {
      ...merged,
      ...(merged.createdAt === undefined ? { createdAt: Date.now() } : {}),
    })
    await writeRecord(id, record)
  }

  // Clean legacy external entries out of setting.yaml; setting.yaml is built-in-only now.
  let cleaned = false
  let nextProfiles: Record<string, unknown> | undefined
  if (rawProfiles) {
    const kept: Record<string, unknown> = {}
    for (const id of AGENT_ROLE_IDS) {
      if (id in rawProfiles) kept[id] = rawProfiles[id]
    }
    if (Object.keys(kept).length !== Object.keys(rawProfiles).length) {
      nextProfiles = kept
      cleaned = true
    }
  }
  let nextOrder: Record<string, unknown> | undefined
  if (rawOrder) {
    const kept: Record<string, unknown> = {}
    for (const id of builtinIds) if (id in rawOrder) kept[id] = rawOrder[id]
    if (Object.keys(kept).length !== Object.keys(rawOrder).length) {
      nextOrder = kept
      cleaned = true
    }
  }
  let nextDisabled: Record<string, unknown> | undefined
  if (rawDisabled) {
    const kept: Record<string, unknown> = {}
    for (const id of builtinIds) if (id in rawDisabled) kept[id] = rawDisabled[id]
    if (Object.keys(kept).length !== Object.keys(rawDisabled).length) {
      nextDisabled = kept
      cleaned = true
    }
  }
  if (!cleaned) return
  const nextSlice: Record<string, unknown> = { ...slice }
  if (nextProfiles !== undefined) nextSlice.profiles = nextProfiles
  if (nextOrder !== undefined || nextDisabled !== undefined) {
    const nextPromptFiles: Record<string, unknown> = { ...(rawPromptFiles ?? {}) }
    if (nextOrder !== undefined) nextPromptFiles.order = nextOrder
    if (nextDisabled !== undefined) nextPromptFiles.disabled = nextDisabled
    nextSlice.promptFiles = nextPromptFiles
  }
  writeUserSettings('agent', nextSlice)
}

/* ---------- hydrate / create / update / delete ---------- */

export async function hydrateExternalAgents(uid: string | null): Promise<void> {
  hydrateEpoch++
  agents = []
  emit()
  if (!uid) return
  await migrateLegacySettings()
  await refreshExternalAgents()
}

export interface CreateExternalAgentOptions {
  /** One-line duty shown in the roster and api.agent.list */
  bio?: string
  /** Built-in avatar catalog id (e.g. `spark`) */
  avatar?: string
  /** Capability baseline reused by the new agent; defaults to tutor */
  baseRole?: 'tutor' | 'examiner' | 'designer'
  /** Exclusive prompts attached to the agent (e.g. the generated role prompt) */
  prompts?: AgentProfile['prompts']
}

async function createExternalAgentOnce(
  rawName: string,
  options?: CreateExternalAgentOptions,
): Promise<ExternalAgentConfig | null> {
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
  const stored = normalizeExternalAgentConfig(
    {
      name: rawName.trim().slice(0, 80) || id,
      ...(options?.bio?.trim() ? { bio: options.bio.trim().slice(0, 200) } : {}),
      ...(options?.avatar?.trim() ? { avatar: options.avatar.trim() } : {}),
      ...(options?.baseRole ? { baseRole: options.baseRole } : {}),
      ...(options?.prompts?.length ? { prompts: options.prompts } : {}),
      createdAt: now,
      updatedAt: now,
    },
    id,
  )
  const record = recordFromStored(id, stored)
  // Create the three directories first: even if the user has not dropped in an avatar / prompt yet, the directory contract stays stable
  await mkdirUserPath(agentPromptsDirOf(id))
  await mkdirUserPath(agentAssetsDirOf(id))
  if (!(await writeRecord(id, record))) return null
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

export function createExternalAgent(
  rawName: string,
  options?: CreateExternalAgentOptions,
): Promise<ExternalAgentConfig | null> {
  const run = createTail.then(() => createExternalAgentOnce(rawName, options))
  createTail = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

/**
 * Delete one external agent: remove the whole directory (agent.json / prompts/ / skills/ /
 * mcp.json / assets/ cleared together), then rescan the roster. Runtime data cleanup (memory,
 * schedules) is handled by the caller; config lives entirely in this directory now.
 */
export async function deleteExternalAgent(id: string): Promise<boolean> {
  if (!isSafeAgentId(id) || RESERVED_IDS.has(id) || (AGENT_ROLE_IDS as readonly string[]).includes(id)) return false
  const removed = await removeUserPath(agentDirOf(id))
  if (!removed) return false
  await refreshExternalAgents()
  return true
}

/**
 * Optimistically merge a profile patch into an external agent and persist the whole manifest.
 * An undefined field clears that override, matching updateAgentProfile's built-in semantics.
 */
export function patchExternalAgentProfile(id: string, patch: Partial<AgentProfile>): Promise<boolean> {
  const cur = agents.find((agent) => agent.id === id)
  if (!cur || !isSafeAgentId(id) || RESERVED_IDS.has(id)) return Promise.resolve(false)
  const mergedProfile = { ...externalAgentProfileOf(cur), ...patch }
  const normalized = normalizeAgentProfileRecord(mergedProfile) ?? {}
  const hasKey = (key: keyof AgentProfile): boolean => Object.prototype.hasOwnProperty.call(patch, key)
  const name = hasKey('name')
    ? (typeof patch.name === 'string' ? patch.name.trim().slice(0, 80) || id : id)
    : (normalized.name?.trim().slice(0, 80) || cur.name || id)
  const bio = hasKey('bio')
    ? (typeof patch.bio === 'string' ? patch.bio.trim().slice(0, 200) : '')
    : (normalized.bio?.trim().slice(0, 200) ?? '')
  const avatarRaw = hasKey('avatar') ? patch.avatar : normalized.avatar
  const avatar = normalizeExternalAvatar(id, avatarRaw) ?? ''
  const raw: Record<string, unknown> = {
    ...normalized,
    name,
    ...(bio ? { bio } : { bio: undefined }),
    ...(avatar ? { avatar } : { avatar: undefined }),
    promptFiles: cur.promptFiles,
    createdAt: cur.createdAt,
    updatedAt: Date.now(),
  }
  const stored = normalizeExternalAgentConfig(raw, id)
  const next = recordFromStored(id, stored)
  replaceRecord(next)
  return writeRecord(id, next)
}

/** Backward-compatible identity patch API (name / bio / avatar only). */
export function updateExternalAgent(
  id: string,
  patch: Partial<Pick<ExternalAgentConfig, 'name' | 'bio' | 'avatar'>>,
): Promise<boolean> {
  return patchExternalAgentProfile(id, patch)
}

function fileNameListFromRuntimeIds(agentId: string, ids: string[] | undefined): string[] {
  if (!Array.isArray(ids)) return []
  const out: string[] = []
  for (const raw of ids) {
    if (typeof raw !== 'string') continue
    const id = raw.trim()
    if (!id) continue
    let fileName: string | null = null
    if (id.startsWith(`agent:${agentId}:`)) fileName = id.slice(`agent:${agentId}:`.length)
    else if (id.startsWith('ext:') || id.startsWith('agent:')) fileName = null
    else fileName = id
    if (fileName && !out.includes(fileName)) out.push(fileName)
  }
  return out
}

/** Persist an external agent's per-layer prompt order/disable list (receives runtime prompt-file ids). */
export function updateExternalAgentPromptFiles(
  id: string,
  entry: { order?: PromptFileOrder; disabled?: PromptFileOrder } | undefined,
): Promise<boolean> {
  const cur = agents.find((agent) => agent.id === id)
  if (!cur || !isSafeAgentId(id)) return Promise.resolve(false)
  const rawFiles = entry
    ? {
        ...(entry.order
          ? {
              order: {
                ...(entry.order.role ? { role: fileNameListFromRuntimeIds(id, entry.order.role) } : {}),
                ...(entry.order.work ? { work: fileNameListFromRuntimeIds(id, entry.order.work) } : {}),
              },
            }
          : {}),
        ...(entry.disabled
          ? {
              disabled: {
                ...(entry.disabled.role ? { role: fileNameListFromRuntimeIds(id, entry.disabled.role) } : {}),
                ...(entry.disabled.work ? { work: fileNameListFromRuntimeIds(id, entry.disabled.work) } : {}),
              },
            }
          : {}),
      }
    : undefined
  const promptFiles = normalizeExternalPromptFiles(rawFiles, id)
  const raw: Record<string, unknown> = {
    ...storedFromRecord(cur),
    ...(promptFiles ? { promptFiles } : { promptFiles: undefined }),
    updatedAt: Date.now(),
  }
  const stored = normalizeExternalAgentConfig(raw, id)
  const next = recordFromStored(id, stored)
  replaceRecord(next)
  return writeRecord(id, next)
}

/** Reset an external agent to defaults: clear overrides/file order, keep identity and baseRole. */
export function resetExternalAgentProfile(id: string): Promise<boolean> {
  const cur = agents.find((agent) => agent.id === id)
  if (!cur || !isSafeAgentId(id)) return Promise.resolve(false)
  const raw: Record<string, unknown> = {
    name: cur.name,
    ...(cur.bio ? { bio: cur.bio } : {}),
    ...(cur.avatar ? { avatar: cur.avatar } : {}),
    ...(cur.baseRole ? { baseRole: cur.baseRole } : {}),
    createdAt: cur.createdAt,
    updatedAt: Date.now(),
  }
  const stored = normalizeExternalAgentConfig(raw, id)
  const next = recordFromStored(id, stored)
  replaceRecord(next)
  return writeRecord(id, next)
}

/** Runtime view: external agents' prompt-file order/disable tables converted to prompt-file ids. */
export function externalPromptFileSettings(): PromptFileSettings {
  const order: Record<string, PromptFileOrder> = {}
  const disabled: Record<string, PromptFileOrder> = {}
  const convert = (agentId: string, value: PromptFileOrder | undefined): PromptFileOrder | undefined => {
    if (!value) return undefined
    const role = value.role?.map((fileName) => agentPromptFileIdOf(agentId, fileName))
    const work = value.work?.map((fileName) => agentPromptFileIdOf(agentId, fileName))
    if (!role?.length && !work?.length) return undefined
    return {
      ...(role?.length ? { role } : {}),
      ...(work?.length ? { work } : {}),
    }
  }
  for (const agent of agents) {
    const files = agent.promptFiles
    if (!files) continue
    const o = convert(agent.id, files.order)
    const d = convert(agent.id, files.disabled)
    if (o) order[agent.id] = o
    if (d) disabled[agent.id] = d
  }
  return {
    ...(Object.keys(order).length ? { order: order as PromptFileSettings['order'] } : {}),
    ...(Object.keys(disabled).length ? { disabled: disabled as PromptFileSettings['disabled'] } : {}),
  }
}

// The user edits agent.json directly / drops an avatar into assets: rescan after writing, so the settings page sees the latest config.
onUserTextWritten((rel) => {
  const match = /^agents\/([^/]+)\/agent\.json$/i.exec(rel)
  if (!match) return
  if (selfWrites.has(match[1])) return
  void refreshExternalAgents()
})

onLocalFileWritten((path) => {
  const root = userAbsPath(AGENTS_DIR)
  if (!root) return
  const norm = (value: string) => value.replace(/\\/g, '/').toLowerCase()
  const p = norm(path)
  if (!p.startsWith(`${norm(root)}/`) || !/\/agent\.json$/i.test(p)) return
  const id = p.slice(norm(root).length + 1).split('/')[0]
  if (id && selfWrites.has(id)) return
  void refreshExternalAgents()
})

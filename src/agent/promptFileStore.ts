/**
 * External prompt file library: `users/{uid}/prompts/*.xml` (shared) and
 * `users/{uid}/agents/{agent-id}/prompts/*.xml` (agent-specific) are the single source of
 * truth. Legacy `.md` is still scanned and edited; new files uniformly land as `.xml`.
 *
 * A file does not equal "added to the current agent": each agent explicitly chooses which
 * files to inject in its own order list. A new file is persisted only, not auto-entering
 * any agent's prompt.
 *
 * On boot, lib/boot's enterUserScope calls hydrate; the UI subscribes via
 * useSyncExternalStore.
 */
import {
  listUserDir,
  mkdirUserPath,
  onUserTextWritten,
  readUserText,
  removeUserPath,
  userAbsPath,
  writeUserText,
} from '../lib/storage'
import { onLocalFileWritten } from '../lib/localFiles'
import {
  AGENTS_DIR,
  agentPromptsDirOf,
  COMMON_PROMPTS_DIR,
  isSafeAgentId,
} from './agentPaths'

export const PROMPT_FILES_DIR = COMMON_PROMPTS_DIR

export type PromptFileScope = 'common' | 'agent'

export interface StoredPromptFile {
  /** Stable id: shared `ext:<fileName>`, specific `agent:<agentId>:<fileName>` */
  id: string
  /** Path relative to the user root (including .xml / legacy .md compatibility) */
  relPath: string
  /** Directory the file lives in */
  scope: PromptFileScope
  /** Owning agent of a specific file; empty for shared */
  agentId?: string
  /** File name under prompts/ (including .xml / legacy .md compatibility) */
  fileName: string
  /** Name shown in the list: file name without .xml / .md */
  name: string
  content: string
}

let files: StoredPromptFile[] = []
const listeners = new Set<() => void>()
let hydrateEpoch = 0

function emit() {
  for (const listener of listeners) listener()
}

export function subscribePromptFiles(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Files visible to the given agent: shared + that agent's specific ones; returns all when omitted. */
export function getExternalPromptFiles(agentId?: string): StoredPromptFile[] {
  if (!agentId) return files
  return files.filter((file) => file.scope === 'common' || file.agentId === agentId)
}

export function promptFileIdOf(fileName: string, agentId?: string): string {
  return agentId ? `agent:${agentId}:${fileName}` : `ext:${fileName}`
}

/** Same id convention as above for callers that only know the agent id and file name. */
export function agentPromptFileIdOf(agentId: string, fileName: string): string {
  return promptFileIdOf(fileName, agentId)
}

/** Absolute path of an external file; used when a tab opens a local file. A string argument is interpreted as a file name under shared prompts/. */
export function promptFileAbsPath(file: { relPath: string } | string): string | null {
  const rel = typeof file === 'string' ? `${PROMPT_FILES_DIR}/${file}` : file.relPath
  return userAbsPath(rel)
}

function displayName(fileName: string): string {
  return fileName.replace(/\.(md|xml)$/i, '')
}

/**
 * Turn the user-supplied name into a safe xml file name.
 *
 * Keep only one base name (no directory separator allowed), strip Windows-disallowed
 * characters, collapse repeated whitespace; an empty name falls back to "prompt", and
 * createPromptFile appends a sequence number on a name collision.
 */
export function safePromptFileName(raw: string): string {
  const base = raw
    .trim()
    .replace(/\.(md|xml)$/i, '')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 60)
  return `${base || 'Prompts'}.xml`
}

async function scanPromptDir(
  dir: string,
  scope: PromptFileScope,
  agentId?: string,
): Promise<StoredPromptFile[]> {
  const entries = await listUserDir(dir)
  const promptFiles = entries
    .filter((entry) => !entry.dir && !entry.name.startsWith('.') && /\.(md|xml)$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => displayName(a).localeCompare(displayName(b), 'zh-Hans-CN'))

  return Promise.all(
    promptFiles.map(async (fileName) => {
      const relPath = `${dir}/${fileName}`
      const content = (await readUserText(relPath)) ?? ''
      return {
        id: promptFileIdOf(fileName, agentId),
        relPath,
        scope,
        ...(agentId ? { agentId } : {}),
        fileName,
        name: displayName(fileName),
        content,
      }
    }),
  )
}

async function scanPromptFiles(): Promise<StoredPromptFile[]> {
  const common = await scanPromptDir(PROMPT_FILES_DIR, 'common')
  const agentEntries = (await listUserDir(AGENTS_DIR)).filter((entry) => entry.dir)
  const agentFiles = await Promise.all(
    agentEntries
      .filter((entry) => isSafeAgentId(entry.name))
      .map((entry) => scanPromptDir(agentPromptsDirOf(entry.name), 'agent', entry.name)),
  )

  return [
    ...common,
    ...agentFiles
      .flat()
      .sort(
        (a, b) =>
          (a.agentId ?? '').localeCompare(b.agentId ?? '', 'zh-Hans-CN') ||
          a.name.localeCompare(b.name, 'zh-Hans-CN'),
      ),
  ]
}

/** Rescan prompts/ and agents/<id>/prompts/. Called after file writes, deletes, and external renames. */
export async function refreshPromptFiles(): Promise<void> {
  const epoch = ++hydrateEpoch
  const next = await scanPromptFiles()
  // A concurrent scan only recognizes the last round: a late-returning earlier round must not overwrite the newer result
  if (epoch !== hydrateEpoch) return
  files = next
  emit()
}

/** Load when switching user scope; clears when uid is null. */
export async function hydratePromptFiles(uid: string | null): Promise<void> {
  hydrateEpoch++
  files = []
  emit()
  if (!uid) return
  await refreshPromptFiles()
}

/**
 * Create one empty prompt file and return its metadata; on a name collision automatically
 * appends `-2`, `-3`.
 * scope='agent' lands under `agents/{agentId}/prompts`; shared lands under `prompts/`.
 * The directory is created first if absent (mkdir failure when it already exists is
 * ignored).
 */
export async function createPromptFile(
  rawName: string,
  opts?: { scope?: PromptFileScope; agentId?: string },
): Promise<StoredPromptFile | null> {
  const scope = opts?.scope ?? 'common'
  const agentId = scope === 'agent' ? opts?.agentId : undefined
  if (scope === 'agent' && (!agentId || !isSafeAgentId(agentId))) return null
  const dir = agentId ? agentPromptsDirOf(agentId) : PROMPT_FILES_DIR
  await mkdirUserPath(dir)
  const baseName = safePromptFileName(rawName)
  const existing = new Set(
    files
      .filter((file) => file.scope === scope && (file.agentId ?? '') === (agentId ?? ''))
      .map((file) => file.fileName.toLowerCase()),
  )
  let fileName = baseName
  let seq = 2
  while (existing.has(fileName.toLowerCase())) {
    fileName = `${baseName.replace(/\.xml$/i, '')}-${seq}.xml`
    seq += 1
  }

  const rel = `${dir}/${fileName}`
  if (!(await writeUserText(rel, ''))) return null
  await refreshPromptFiles()
  return files.find((file) => file.relPath === rel) ?? null
}

/**
 * Copy one shared prompt file into an agent's own prompts/ directory. External agents keep
 * their files self-contained inside `agents/{id}/`; when the user adds a shared prompt to one,
 * the content is copied rather than referenced across directories. Same name + same content
 * is idempotent; a different file with the same name gets a `-2` suffix.
 */
export async function copySharedPromptToAgent(
  fileName: string,
  agentId: string,
): Promise<StoredPromptFile | null> {
  if (!isSafeAgentId(agentId)) return null
  const shared = files.find((file) => file.scope === 'common' && file.fileName === fileName)
  if (!shared) return null
  const dir = agentPromptsDirOf(agentId)
  await mkdirUserPath(dir)
  const own = files.filter((file) => file.scope === 'agent' && file.agentId === agentId)
  const same = own.find((file) => file.fileName.toLowerCase() === fileName.toLowerCase())
  if (same) {
    if (same.content === shared.content) return same
    const baseName = fileName.replace(/\.(md|xml)$/i, '')
    const ext = /\.(md|xml)$/i.exec(fileName)?.[0] ?? '.xml'
    const occupied = new Set(own.map((file) => file.fileName.toLowerCase()))
    let seq = 2
    let target = `${baseName}-${seq}${ext}`
    while (occupied.has(target.toLowerCase())) {
      seq += 1
      target = `${baseName}-${seq}${ext}`
    }
    const rel = `${dir}/${target}`
    if (!(await writeUserText(rel, shared.content))) return null
    await refreshPromptFiles()
    return files.find((file) => file.relPath === rel) ?? null
  }
  const rel = `${dir}/${fileName}`
  if (!(await writeUserText(rel, shared.content))) return null
  await refreshPromptFiles()
  return files.find((file) => file.relPath === rel) ?? null
}

/** Delete one external prompt file (also counts as success when absent; after refresh the list naturally drops it). */
export async function deletePromptFile(file: { relPath: string } | string): Promise<boolean> {
  const target =
    typeof file === 'string' ? { relPath: `${PROMPT_FILES_DIR}/${file}` } : file
  const ok = await removeUserPath(target.relPath)
  await refreshPromptFiles()
  return ok
}

// A file is edited and saved through a normal local-file tab: on a successful write it is read back again, ensuring the next round's prompt uses the new content
onUserTextWritten((rel) => {
  if (!/\.(md|xml)$/i.test(rel)) return
  if (rel.startsWith(`${PROMPT_FILES_DIR}/`)) {
    void refreshPromptFiles()
    return
  }
  if (/^agents\/[^/]+\/prompts\/[^/]+\.(md|xml)$/i.test(rel)) void refreshPromptFiles()
})

// The same file may also be saved by a normal local-file tab (the local channel writes an absolute path); it too must be read back again
onLocalFileWritten((path) => {
  const roots = [userAbsPath(PROMPT_FILES_DIR), userAbsPath(AGENTS_DIR)].filter(
    (value): value is string => Boolean(value),
  )
  if (!roots.length || !/\.(md|xml)$/i.test(path)) return
  const norm = (value: string) => value.replace(/\\/g, '/').toLowerCase().replace(/\/$/, '')
  if (!roots.some((root) => norm(path).startsWith(`${norm(root)}/`))) return
  void refreshPromptFiles()
})

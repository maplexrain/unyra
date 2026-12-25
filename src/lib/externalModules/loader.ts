/**
 * External component file loader.
 *
 * This layer only handles '.tsx files in the directory → usable module objects': scan `doc-design/`,
 * compile from source, record errors, notify hot updates. The specific semantics of 'document
 * components / classroom components / effects / sound effects' are interpreted by their own
 * registries, avoiding circular dependencies.
 *
 * Security boundary: the files are code the user placed in the local user dir; it follows the
 * local-first app convention. The compile provides only React and jsx-runtime, no internal app
 * objects are injected. A component's render function only receives the HTML inside its tags.
 */
import { ensureUserDir, listUserDir, onUserTextWritten, readUserText, removeUserPath, userAbsPath, userPath, writeUserText } from '../storage'
import { onLocalFileWritten } from '../localFiles'
import { compileExternalTsx } from './compile'
import {
  EXTERNAL_MODULES_DIR,
  type ExternalModuleError,
  type ExternalModuleKind,
  type ExternalModuleRecord,
} from './types'

const KINDS: ExternalModuleKind[] = [
  'doc-component',
  'classroom-component',
  'classroom-animation',
  'classroom-sound',
]

const listeners = new Set<() => void>()
let modules: ExternalModuleRecord[] = []
let errors: ExternalModuleError[] = []
let lastSources = new Map<string, string>()
let hydrated = false
let pollTimer: number | null = null
let refreshChain: Promise<boolean> = Promise.resolve(false)

function isKind(value: unknown): value is ExternalModuleKind {
  return typeof value === 'string' && (KINDS as string[]).includes(value)
}

function emit(): void {
  for (const listener of listeners) {
    try {
      listener()
    } catch (err) {
      console.warn('[externalModules] listener failed:', err)
    }
  }
}

export function subscribeExternalModules(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function isExternalModulesHydrated(): boolean {
  return hydrated
}

export function listExternalModules(kind?: ExternalModuleKind): ExternalModuleRecord[] {
  return kind ? modules.filter((m) => m.kind === kind) : modules.slice()
}

export function getExternalModule(kind: ExternalModuleKind, idOrAlias: string): ExternalModuleRecord | undefined {
  const target = idOrAlias.trim().toLowerCase()
  if (!target) return undefined
  return modules.find(
    (m) =>
      m.kind === kind &&
      (m.id.toLowerCase() === target ||
        String(m.def.id ?? '').toLowerCase() === target ||
        String(m.def.tag ?? '').toLowerCase() === target ||
        String(m.def.verb ?? '').toLowerCase() === target ||
        String(m.def.name ?? '').toLowerCase() === target),
  )
}

export function externalModuleErrors(): ExternalModuleError[] {
  return errors.slice()
}

export function findExternalModuleByFile(fileName: string): ExternalModuleRecord | undefined {
  return modules.find((m) => m.fileName === fileName)
}

function compileOne(fileName: string, source: string): { record?: ExternalModuleRecord; error?: ExternalModuleError } {
  const result = compileExternalTsx(source, fileName)
  if (result.error || !result.def) {
    return { error: { fileName, message: result.error || 'The module has no exported object' } }
  }
  const raw = result.def
  if (!isKind(raw.kind)) {
    return {
      error: {
        fileName,
        message: `kind must be one of ${KINDS.join(' / ')} (received: ${String(raw.kind ?? 'missing')})`,
      },
    }
  }
  if (raw.component != null && typeof raw.component !== 'function') {
    return { error: { fileName, message: 'component must be a React component function' } }
  }
  if ((raw.kind === 'doc-component' || raw.kind === 'classroom-component') && typeof raw.component !== 'function') {
    return { error: { fileName, message: `${raw.kind} must export a component React component` } }
  }

  let id = ''
  if (raw.kind === 'doc-component') id = String(raw.id ?? raw.tag ?? '')
  else if (raw.kind === 'classroom-component') id = String(raw.tag ?? '')
  else if (raw.kind === 'classroom-animation') id = String(raw.verb ?? '')
  else id = String(raw.name ?? '')
  id = id.trim()
  if (!id) {
    return { error: { fileName, message: `${raw.kind} is missing id / tag / verb / name` } }
  }

  return {
    record: {
      kind: raw.kind,
      id,
      file: `${EXTERNAL_MODULES_DIR}/${fileName}`,
      fileName,
      source,
      def: raw,
      loadedAt: Date.now(),
    },
  }
}

async function readAllModules(): Promise<{
  next: ExternalModuleRecord[]
  nextErrors: ExternalModuleError[]
  nextSources: Map<string, string>
  changed: boolean
}> {
  const dir = userPath(EXTERNAL_MODULES_DIR)
  if (!dir) {
    return {
      next: [],
      nextErrors: [],
      nextSources: new Map(),
      changed: modules.length > 0 || errors.length > 0 || lastSources.size > 0,
    }
  }

  let entries: Array<{ name: string; dir: boolean }> = []
  try {
    entries = await listUserDir(EXTERNAL_MODULES_DIR)
  } catch {
    entries = []
  }
  const files = entries
    .filter((entry) => !entry.dir && entry.name.toLowerCase().endsWith('.tsx'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b))

  const next: ExternalModuleRecord[] = []
  const nextErrors: ExternalModuleError[] = []
  const seen = new Map<string, string>()
  const nextSources = new Map<string, string>()
  let changed = files.length !== lastSources.size

  for (const fileName of files) {
    const source = await readUserText(`${EXTERNAL_MODULES_DIR}/${fileName}`)
    if (source == null) {
      nextErrors.push({ fileName, message: 'Could not read file content' })
      changed = true
      continue
    }
    nextSources.set(fileName, source)
    if (lastSources.get(fileName) !== source) changed = true

    const result = compileOne(fileName, source)
    if (result.error) {
      nextErrors.push(result.error)
      continue
    }
    const record = result.record!
    const duplicateKey = `${record.kind}:${record.id.toLowerCase()}`
    if (seen.has(duplicateKey)) {
      nextErrors.push({ fileName, message: `Duplicate ${record.kind} id with ${seen.get(duplicateKey)}: ${record.id}` })
      continue
    }
    seen.set(duplicateKey, fileName)
    next.push(record)
  }

  if (nextErrors.length || errors.length) {
    const signature = (list: ExternalModuleError[]) => list.map((e) => `${e.fileName}:${e.message}`).join('\n')
    if (signature(nextErrors) !== signature(errors)) changed = true
  }

  return { next, nextErrors, nextSources, changed }
}

/** Re-read the directory. Concurrent calls queue up, so an immediate refresh after registration does not overwrite the next refresh. */
export function refreshExternalModules(force = false): Promise<boolean> {
  const run = refreshChain.then(async () => {
    if (!userPath(EXTERNAL_MODULES_DIR)) {
      if (modules.length || errors.length) {
        modules = []
        errors = []
        lastSources = new Map()
        emit()
      }
      return false
    }
    const result = await readAllModules()
    if (!force && !result.changed) return false
    modules = result.next
    errors = result.nextErrors
    lastSources = result.nextSources
    emit()
    return true
  })
  refreshChain = run.catch(() => false)
  return run
}

/** Start polling for hot updates; only called after hydrate. Tests can stop it. */
export function startExternalModulesPolling(intervalMs = 2200): void {
  if (typeof window === 'undefined') return
  if (pollTimer) window.clearInterval(pollTimer)
  pollTimer = window.setInterval(() => {
    if (!document.hidden) void refreshExternalModules()
  }, Math.max(600, intervalMs))
}

export function stopExternalModulesPolling(): void {
  if (pollTimer && typeof window !== 'undefined') window.clearInterval(pollTimer)
  pollTimer = null
}

/** Called after entering the user scope: ensure the directory exists, run the first scan, and start hot-update polling. */
export async function hydrateExternalModules(): Promise<void> {
  if (!userPath(EXTERNAL_MODULES_DIR)) {
    modules = []
    errors = []
    lastSources = new Map()
    hydrated = false
    stopExternalModulesPolling()
    emit()
    return
  }
  await ensureUserDir(EXTERNAL_MODULES_DIR)
  hydrated = true
  await refreshExternalModules(true)
  startExternalModulesPolling()
}

/** Clear the current user's module cache (on logout / user switch). */
export function clearExternalModules(): void {
  stopExternalModulesPolling()
  hydrated = false
  modules = []
  errors = []
  lastSources = new Map()
  emit()
}

/** Write an external module file and hot-update immediately; fileName comes from templates.externalModuleFileName. */
export async function writeExternalModuleFile(
  fileName: string,
  source: string,
): Promise<{ ok: boolean; file?: string; error?: string }> {
  const safe = fileName.replace(/[\\/]/g, '_').trim()
  if (!safe.toLowerCase().endsWith('.tsx')) return { ok: false, error: 'External components must be .tsx files' }
  const ok = await writeUserText(`${EXTERNAL_MODULES_DIR}/${safe}`, source)
  if (!ok) return { ok: false, error: 'Failed to write the external component file (not signed in or data directory not writable)' }
  await refreshExternalModules(true)
  const error = errors.find((e) => e.fileName === safe)
  if (error) return { ok: false, error: error.message, file: `${EXTERNAL_MODULES_DIR}/${safe}` }
  return { ok: true, file: `${EXTERNAL_MODULES_DIR}/${safe}` }
}

/** Delete an external module file and refresh the cache. */
export async function deleteExternalModuleFile(fileName: string): Promise<{ ok: boolean; error?: string }> {
  const safe = fileName.replace(/[\\/]/g, '_').trim()
  const ok = await removeUserPath(`${EXTERNAL_MODULES_DIR}/${safe}`)
  if (!ok) return { ok: false, error: 'Failed to delete the external component file' }
  await refreshExternalModules(true)
  return { ok: true }
}

/** Absolute path of the current directory on disk (used by the settings page's 'open folder') */
export function externalModulesAbsDir(): string | null {
  return userAbsPath(EXTERNAL_MODULES_DIR)
}

/**
 * Both in-app saves and external-editor saves trigger a refresh: storage writes recognize only
 * relative paths, local writes only absolute paths, and both are subscribed once, avoiding 'changes
 * made in the app do not take effect, nor do changes made in VSCode'.
 */
onUserTextWritten((rel) => {
  if (rel.startsWith(`${EXTERNAL_MODULES_DIR}/`) && rel.toLowerCase().endsWith('.tsx')) {
    void refreshExternalModules()
  }
})
onLocalFileWritten((abs) => {
  const dir = externalModulesAbsDir()
  if (!dir) return
  const normalized = abs.replace(/\\/g, '/').toLowerCase()
  if (normalized.startsWith(dir.replace(/\\/g, '/').toLowerCase() + '/') && normalized.endsWith('.tsx')) {
    void refreshExternalModules()
  }
})

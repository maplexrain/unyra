/**
 * Owns global settings (the machine-bound copy): data root directory, close behavior, auto-update toggle
 * and update channel, built-in plugin toggles, and the theme background for window open. This module-level
 * globalCache and the functions reading/writing it stay here; do not split.
 *
 * Also: errText / isMissing and the two result types shared by storage submodules live here — it depends
 * on no sibling module and sits at the bottom of the dependency graph; opening another file for these four
 * lines is not worth it.
 */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import { app, nativeTheme } from 'electron'
import { isUpdateChannel } from '../update-core'
import { getLocale, t } from '../i18n'
import { getUserDataDir } from './userData'

import type { CloseBehavior, NoticeSettings, NoticeTranslationEntry, UpdateChannel } from '../../shared/ipc'

// CloseBehavior used to be written here too (verbatim duplicate of electron/preload.ts and src/lib/native.ts):
// now unified in shared/ipc.ts and re-exported as-is (electron/storage.ts still re-exports it).
export type { CloseBehavior }

export const CLOSE_BEHAVIORS: readonly CloseBehavior[] = ['ask', 'close', 'tray']

export const isCloseBehavior = (v: unknown): v is CloseBehavior =>
  typeof v === 'string' && (CLOSE_BEHAVIORS as readonly string[]).includes(v)

export interface GlobalSettings {
  version: 1
  /** User data root directory. Empty string means "use default" — the app data directory in appdata */
  root: string
  /** Close behavior. Also machine-bound: logging in as another user on the same machine should not change how windows close */
  closeBehavior: CloseBehavior
  /**
   * UI language ('zh' Chinese / 'en' English). Machine-bound: language is "how the person on this
   * machine reads the UI", and should not revert when another user logs in. The renderer owns the
   * language state (src/i18n); this is only the default (system language) and the persistence point.
   */
  uiLocale: string
  /**
   * Whether to automatically check and download updates. Also machine-bound: updates install on the
   * machine, not under any user account. When off: no check at launch and no polling (**not even a
   * request**); the settings "check latest version" can still check once on explicit user request.
   */
  autoUpdate: boolean
  /**
   * Update channel (stable / beta): which tier to receive new versions at; also machine-bound. Default
   * stable — most reliable; those who want betas switch it in settings themselves (criteria and semantics
   * in the update-core notes).
   */
  updateChannel: UpdateChannel
  /**
   * Local state of remote announcements (whether to auto-popup, version at last popup, which ids read).
   *
   * Why global settings: announcements are app-level and machine-bound — logging in as another user on
   * the same machine should not pop them again, and turning off auto-popup should apply to all users on
   * this machine. Semantics in NoticeSettings in shared/ipc.
   */
  notice: NoticeSettings
}

/** Default announcement state: pop on every open (autoShow=true), never popped yet (version empty) */
export const DEFAULT_NOTICE: NoticeSettings = { autoShow: true, shownVersion: '', readIds: [], translations: {} }

/** Global settings filename (inside appdata) */
const GLOBAL_FILE = 'global.yaml'
/** Session filename (inside appdata). Login state is machine-local, not in the data directory */
const SESSION_FILE = 'session.json'

export type Result = { ok: true } | { ok: false; error: string }
export type ReadResult = { ok: true; content: string | null } | { ok: false; error: string }

export const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

export const isMissing = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as NodeJS.ErrnoException).code === 'ENOENT'

/* ---------- Global settings ---------- */

const globalPath = (): string => path.join(getUserDataDir(), GLOBAL_FILE)
/** Last successfully written content. Fallback when the main file is corrupted externally */
const globalBackupPath = (): string => globalPath() + '.bak'
/**
 * Raw text of the main file when it exists but cannot be parsed (truncated / bad encoding / permissions).
 *
 * Why keep it: root in this file is the only clue to "where the user's data actually lives". Unreadable
 * does not mean never configured; once we proceed on defaults and write back, the user's directory
 * setting is gone forever — issue #143 reported exactly this.
 */
let globalUnreadable = ''
/** This round was read from .bak: the good backup must never be overwritten by the broken main file */
let globalFromBackup = false

/**
 * Read the global settings file; fall back to .bak when the main file cannot be parsed.
 *
 * An "empty file" counts as broken: a writeFileSync killed halfway leaves exactly 0 bytes, and
 * parseYaml('') does not error, only returns null — that is how it used to fall back silently all the
 * way.
 */
function readGlobalFile(): Partial<GlobalSettings> | null {
  let text: string
  try {
    text = fs.readFileSync(globalPath(), 'utf-8')
  } catch (err) {
    // A missing file (first run) is not broken; an unreadable one (permissions / bad sector) leaves evidence
    if (!isMissing(err)) globalUnreadable = '[Unreadable] ' + errText(err)
    return readGlobalBackup()
  }
  if (!text.trim()) {
    globalUnreadable = text
    return readGlobalBackup()
  }
  try {
    return parseYaml(text) as Partial<GlobalSettings> | null
  } catch {
    globalUnreadable = text
    return readGlobalBackup()
  }
}

function readGlobalBackup(): Partial<GlobalSettings> | null {
  try {
    const text = fs.readFileSync(globalBackupPath(), 'utf-8')
    if (!text.trim()) return null
    const raw = parseYaml(text) as Partial<GlobalSettings> | null
    if (raw) globalFromBackup = true
    return raw
  } catch {
    return null
  }
}
export const sessionPath = (): string => path.join(getUserDataDir(), SESSION_FILE)

/** Default root directory: the app data directory in appdata */
export const defaultRoot = (): string => getUserDataDir()

/**
 * Startup window background color: resolved to a paper color by "session user → setting.yaml →
 * appearance.theme".
 *
 * backgroundColor applies before the first frame renders: for a pure-black theme, opening a light
 * window first and waiting for the renderer to switch color would flash white on every launch. Only
 * `system` resolves to light/dark via the main process nativeTheme; an explicit theme uses the user's
 * chosen set directly. Unreadable session / settings files (fresh install, logged out, hand-edited
 * broken) all fall back to the default paper color: this is a best-effort before window open and must not
 * throw.
 */
const THEME_BACKGROUND: Record<string, string> = {
  light: '#f5f2eb',
  dark: '#17150f',
  sepia: '#f2ead7',
  amber: '#faf0e3',
  pink: '#fbf3f4',
  blue: '#eef3f7',
  green: '#f1f6ee',
  purple: '#f2f0f6',
  white: '#ffffff',
  graphite: '#1b1b1d',
  navy: '#10141f',
  contrast: '#000000',
  black: '#000000',
}

export function startupBackground(): string {
  return THEME_BACKGROUND[resolveThemeName()] ?? THEME_BACKGROUND.light
}

/** These themes have dark backgrounds; context menus / selection overlays must use the dark surface accordingly (same group as DARK_THEMES in src/lib/appearance.ts) */
const DARK_THEME_NAMES = new Set(['dark', 'graphite', 'navy', 'contrast', 'black', 'cyber'])

/**
 * Current **app theme** (not system theme): the menu is the app's own UI; when the system is dark and the
 * app is on a light theme, a black menu should not pop up. Read path matches the window background
 * exactly: session user → setting.yaml → appearance.theme, with system resolved via nativeTheme.
 */
function resolveThemeName(): string {
  try {
    const raw = JSON.parse(fs.readFileSync(sessionPath(), 'utf-8')) as { userId?: unknown } | null
    const userId = typeof raw?.userId === 'string' ? raw.userId : ''
    if (!userId) return 'light'
    const settingPath = path.join(currentRoot(), 'users', userId, 'setting.yaml')
    const setting = parseYaml(fs.readFileSync(settingPath, 'utf-8')) as {
      appearance?: { theme?: unknown }
    } | null
    const theme = typeof setting?.appearance?.theme === 'string' ? setting.appearance.theme : 'system'
    if (theme !== 'system') return theme
    return nativeTheme?.shouldUseDarkColors ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

export function currentThemeIsDark(): boolean {
  return DARK_THEME_NAMES.has(resolveThemeName())
}

let globalCache: GlobalSettings | null = null

export function loadGlobal(): GlobalSettings {
  if (globalCache) return globalCache
  let root = ''
  let closeBehavior: CloseBehavior = 'ask'
  // Guess from system language when no UI language is stored (same detection as electron/i18n)
  let uiLocale: string = getLocale()
  // On by default: only installing new versions fixes bugs; this is what most people want by default
  let autoUpdate = true
  // Stable by default: the most reliable tier; beta requires the user to switch to it explicitly in settings
  let updateChannel: UpdateChannel = 'stable'
  // Announcement state: unrecognized fields all fall back to defaults (pop on every open, none read)
  let notice: NoticeSettings = { ...DEFAULT_NOTICE }
  const raw = readGlobalFile()
  if (raw && typeof raw.root === 'string') root = raw.root.trim()
  // Unrecognized values all fall back to defaults: this file is hand-editable; breaking it must not leave the window unable to close
  if (raw && isCloseBehavior(raw.closeBehavior)) closeBehavior = raw.closeBehavior
  if (raw && (raw.uiLocale === 'zh' || raw.uiLocale === 'en')) uiLocale = raw.uiLocale
  if (raw && typeof raw.autoUpdate === 'boolean') autoUpdate = raw.autoUpdate
  if (raw && isUpdateChannel(raw.updateChannel)) updateChannel = raw.updateChannel
  if (raw && raw.notice && typeof raw.notice === 'object') notice = normalizeNotice(raw.notice)
  globalCache = { version: 1, root, closeBehavior, uiLocale, autoUpdate, updateChannel, notice }
  return globalCache
}

/**
 * Reduce the announcement state read from disk to an **always valid** value.
 *
 * This file is hand-editable; a bad hand edit (e.g. readIds written as a string) must not hand the
 * announcement module a strange shape — it crosses IPC and feeds renderer decisions, so field types must
 * be pinned.
 */
function normalizeNoticeTranslations(raw: unknown): Record<string, NoticeTranslationEntry> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, NoticeTranslationEntry> = {}
  const entries = Object.entries(raw as Record<string, unknown>)
  for (const [key, value] of entries) {
    if (!key || !value || typeof value !== 'object' || Array.isArray(value)) continue
    const v = value as Partial<NoticeTranslationEntry>
    if (
      typeof v.lang !== 'string' ||
      !v.lang.trim() ||
      typeof v.sourceHash !== 'string' ||
      !v.sourceHash ||
      typeof v.title !== 'string' ||
      typeof v.content !== 'string'
    ) {
      continue
    }
    out[key] = {
      lang: v.lang.trim(),
      sourceHash: v.sourceHash,
      title: v.title,
      content: v.content,
      updatedAt: typeof v.updatedAt === 'number' && Number.isFinite(v.updatedAt) ? v.updatedAt : 0,
    }
  }
  return out
}

function normalizeNotice(raw: Partial<NoticeSettings> | null | undefined): NoticeSettings {
  const autoShow = typeof raw?.autoShow === 'boolean' ? raw.autoShow : DEFAULT_NOTICE.autoShow
  const shownVersion = typeof raw?.shownVersion === 'string' ? raw.shownVersion.trim() : ''
  const readIds = Array.isArray(raw?.readIds)
    ? raw.readIds.filter((id): id is string => typeof id === 'string' && !!id.trim())
    : []
  const translations = normalizeNoticeTranslations(raw?.translations)
  return { autoShow, shownVersion, readIds, translations }
}

function persistGlobal(): void {
  const data = loadGlobal()
  const target = globalPath()
  fs.mkdirSync(path.dirname(target), { recursive: true })
  /*
      The main file is the broken one: keep a verbatim copy as evidence before overwriting. The user can
      still send it over, and we can still fish the root line out by eye (this is the most important
      information in #143 that was already unrecoverable).
    */
  if (globalUnreadable) {
    try {
      fs.writeFileSync(target + '.corrupt-' + Date.now() + '.txt', globalUnreadable, 'utf-8')
    } catch {
      // If evidence cannot be kept, it must not block this normal write
    }
    globalUnreadable = ''
  }
  const text = stringifyYaml(data, { lineWidth: 0 })
  /*
      Write .tmp first, then rename: a kill midway (quitAndInstall during update, task manager, power
      loss) leaves only an unrecognized tmp, and the main file keeps the previous complete content. A
      truncated direct writeFileSync means the whole settings file — including root — is unreadable, and
      the next save writes defaults back, permanently losing the user's data-directory setting.
    */
  const tmp = target + '.tmp'
  fs.writeFileSync(tmp, text, 'utf-8')
  // Keep the previous copy as .bak. The restore-from-backup round does not overwrite it: that would swap the only good copy for a broken one
  if (!globalFromBackup) {
    try {
      fs.copyFileSync(target, globalBackupPath())
    } catch {
      // First write: no old file yet
    }
  }
  fs.renameSync(tmp, target)
  globalFromBackup = false
}

/** Currently active root directory */
export function currentRoot(): string {
  return loadGlobal().root || defaultRoot()
}

/* ---------- Data root × install directory risk detection ---------- */

/**
 * Install directory (directory holding the exe). Returns null in dev: the exe lives in electron under
 * node_modules, the "install directory" concept does not exist, and the check would only false-positive.
 */
function installDirOf(): string | null {
  if (!app?.isPackaged) return null
  try {
    return fs.realpathSync(path.dirname(app.getPath('exe')))
  } catch {
    return null
  }
}

/** Path normalization: resolve + trim trailing separator; on Windows also lowercase (case-insensitive partition) */
function normPath(p: string): string {
  const resolved = path.resolve(p).replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** Risk type for data root × install directory (shape matches RootRisk in shared/ipc) */
export type RootRisk = 'inside-install-dir' | 'contains-install-dir'

/**
 * **Mutual containment** check between data root and install directory (RootRisk in shared/ipc).
 *
 * Why block: updates go through electron-updater + silent NSIS install, which silently uninstalls the
 * old version first — the uninstaller clears the whole install directory. If the data root has any
 * containment relation to the install directory (inside it, or wrapping it), data will (or may) be
 * deleted along at update time. `deleteAppDataOnUninstall: false` only protects userData in appdata
 * (where global.yaml lives), not the user-chosen data root — this is the root cause of reported "data
 * gone after update". Rejecting at the `setRoot` entry is the cheapest fix.
 */
export function dataRootRiskOf(root: string): RootRisk | null {
  const installDir = installDirOf()
  if (!installDir || !root.trim()) return null
  let r: string
  try {
    r = normPath(fs.realpathSync(root))
  } catch {
    r = normPath(root)
  }
  const i = normPath(installDir)
  if (r === i || r.startsWith(i + path.sep)) return 'inside-install-dir'
  if (i.startsWith(r + path.sep)) return 'contains-install-dir'
  return null
}

/**
 * Switch the root directory. Empty string restores the default. Before persisting, create the directory
 * and write a probe file: saving a non-writable path would only make every later read/write fail
 * silently; better to tell the user on the spot.
 *
 * No migration of data in the old directory — changing directory means changing the data copy; the old
 * one stays as-is.
 */
export async function setRoot(dir: unknown): Promise<{ ok: boolean; root: string; error?: string }> {
  const wanted = typeof dir === 'string' ? dir.trim() : ''
  const next = wanted || defaultRoot()
  // Install-directory containment is checked before writability: it can be judged before the directory exists, no need to plant the landmine first
  const risk = dataRootRiskOf(next)
  if (risk === 'inside-install-dir') {
    return {
      ok: false,
      root: currentRoot(),
      error: t('The data directory cannot be inside the installation folder: updates wipe that folder and your data with it. Pick a location outside it.'),
    }
  }
  if (risk === 'contains-install-dir') {
    return {
      ok: false,
      root: currentRoot(),
      error: t('The data directory cannot contain the installation folder: updates wipe that folder. Keep them separate.'),
    }
  }
  try {
    await fsp.mkdir(next, { recursive: true })
    const probe = path.join(next, '.unyra-write-test')
    await fsp.writeFile(probe, 'ok', 'utf-8')
    await fsp.rm(probe, { force: true })
  } catch (err) {
    return { ok: false, root: currentRoot(), error: t('The directory isn\'t writable: {0}', errText(err)) }
  }
  // A wholesale replacement would lose other global settings (e.g. close behavior); change only this one field
  globalCache = { ...loadGlobal(), root: wanted }
  try {
    persistGlobal()
  } catch (err) {
    return { ok: false, root: next, error: t('The settings couldn\'t be saved: {0}', errText(err)) }
  }
  return { ok: true, root: next }
}

/* ---------- Close behavior ---------- */

/** Currently active close behavior */
export function closeBehavior(): CloseBehavior {
  return loadGlobal().closeBehavior
}

/**
 * Change close behavior and persist. Unrecognized values are ignored; the caller treats the return value
 * as authoritative. A failed write applies to this run only — this is not worth making "close" fail over.
 */
export function setCloseBehavior(value: unknown): CloseBehavior {
  if (!isCloseBehavior(value)) return closeBehavior()
  const next: GlobalSettings = { ...loadGlobal(), closeBehavior: value }
  globalCache = next
  try {
    persistGlobal()
  } catch {
    // Persist failed: this run still uses the new value
  }
  return next.closeBehavior
}

/* ---------- UI language ---------- */

/** Currently active UI language (machine-bound; the renderer owns language state; this manages only the default and persistence) */
export function uiLocale(): string {
  return loadGlobal().uiLocale
}

/**
 * Store the UI language and persist. A failed write applies to this run only —
 * same rule as close behavior: not worth making one click fail over.
 */
export function setUiLocale(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return uiLocale()
  const clean = value.trim()
  const next: GlobalSettings = { ...loadGlobal(), uiLocale: clean }
  globalCache = next
  try {
    persistGlobal()
  } catch {
    // Persist failed: this run still uses the new value
  }
  return next.uiLocale
}

/* ---------- Auto-update toggle ---------- */

/** Whether to automatically check and download updates (on by default) */
export function autoUpdate(): boolean {
  return loadGlobal().autoUpdate
}

/**
 * Change the auto-update toggle and persist. Unrecognized values are ignored (caller treats the return
 * value as authoritative); a failed write applies to this run only — likewise not worth making one click
 * fail over.
 */
export function setAutoUpdate(value: unknown): boolean {
  if (typeof value !== 'boolean') return autoUpdate()
  const next: GlobalSettings = { ...loadGlobal(), autoUpdate: value }
  globalCache = next
  try {
    persistGlobal()
  } catch {
    // Persist failed: this run still uses the new value
  }
  return next.autoUpdate
}

/* ---------- Update channel (stable / beta) ---------- */

/** Current update channel (default stable) */
export function updateChannel(): UpdateChannel {
  return loadGlobal().updateChannel
}

/**
 * Change the update channel and persist. Unrecognized values are ignored (caller treats the return
 * value as authoritative); a failed write applies to this run only — same rule as the other fields.
 */
export function setUpdateChannel(value: unknown): UpdateChannel {
  if (!isUpdateChannel(value)) return updateChannel()
  const next: GlobalSettings = { ...loadGlobal(), updateChannel: value }
  globalCache = next
  try {
    persistGlobal()
  } catch {
    // Persist failed: this run still uses the new value
  }
  return next.updateChannel
}

/* ---------- Announcement (local state of remote announcements) ---------- */

/** Currently active announcement state (a copy; caller edits do not affect the cache) */
export function noticeSettings(): NoticeSettings {
  const n = loadGlobal().notice
  return { ...n, readIds: [...n.readIds], translations: { ...(n.translations ?? {}) } }
}

/**
 * Change announcement state and persist. **Merge by field**: the renderer changes only the field it cares
 * about each time (check "don't auto-popup again", or catch up the popped version); untouched fields
 * must not move — a wholesale replacement would let two concurrent writes overwrite each other.
 *
 * Same rule as the other fields: unrecognized values ignored, failed write applies to this run only; a
 * persistence failure must not interrupt the UI.
 */
export function setNoticeSettings(patch: Partial<NoticeSettings>): NoticeSettings {
  const cur = loadGlobal().notice
  const next: NoticeSettings = normalizeNotice({
    autoShow: typeof patch.autoShow === 'boolean' ? patch.autoShow : cur.autoShow,
    shownVersion: typeof patch.shownVersion === 'string' ? patch.shownVersion : cur.shownVersion,
    readIds: Array.isArray(patch.readIds) ? patch.readIds : cur.readIds,
    translations: patch.translations !== undefined ? patch.translations : cur.translations,
  })
  globalCache = { ...loadGlobal(), notice: next }
  try {
    persistGlobal()
  } catch {
    // Persist failed: this run still uses the new value
  }
  return { ...next, readIds: [...next.readIds], translations: { ...(next.translations ?? {}) } }
}

/* ---------- Directory picker ---------- */

async function pickDirectoryNativeOS(defaultPath?: string): Promise<{ ok: boolean; canceled?: boolean; root?: string; error?: string }> {
  const { execFile } = await import('node:child_process')
  if (process.platform === 'win32') {
    return new Promise((resolve) => {
      const script = `
Add-Type -AssemblyName System.Windows.Forms
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = '${t('Choose where your user data is stored')}'
$d.ShowNewFolderButton = $true
${defaultPath ? `$d.SelectedPath = '${defaultPath.replace(/'/g, "''")}'` : ''}
if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
  Write-Output $d.SelectedPath
}
`
      execFile('powershell.exe', ['-NoProfile', '-STA', '-Command', script], { timeout: 120000 }, (err, stdout) => {
        if (err) {
          resolve({ ok: false, error: err.message })
        } else {
          const picked = stdout.trim()
          if (!picked) resolve({ ok: false, canceled: true })
          else resolve({ ok: true, root: picked })
        }
      })
    })
  } else if (process.platform === 'darwin') {
    return new Promise((resolve) => {
      const script = `POSIX path of (choose folder with prompt ${JSON.stringify(t('Choose where to store your data'))})`
      execFile('osascript', ['-e', script], { timeout: 120000 }, (err, stdout) => {
        if (err) {
          resolve({ ok: false, canceled: true })
        } else {
          const picked = stdout.trim()
          if (!picked) resolve({ ok: false, canceled: true })
          else resolve({ ok: true, root: picked })
        }
      })
    })
  }
  return { ok: false, error: t('The current service-side environment does not support the native directory dialog') }
}

export async function pickRoot(): Promise<{ ok: boolean; canceled?: boolean; root?: string; error?: string }> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron')
    if (electron?.dialog?.showOpenDialog) {
      const win = electron.BrowserWindow?.getFocusedWindow?.() ?? electron.BrowserWindow?.getAllWindows?.()[0] ?? undefined
      const { canceled, filePaths } = await electron.dialog.showOpenDialog(win!, {
        title: t('Choose where to store your data'),
        defaultPath: currentRoot(),
        properties: ['openDirectory', 'createDirectory'],
      })
      const picked = filePaths?.[0]
      if (canceled || !picked) return { ok: false, canceled: true }
      return { ok: true, root: picked }
    }
  } catch {
    // not in electron
  }

  try {
    return await pickDirectoryNativeOS(currentRoot())
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

/**
 * Startup and user-scope orchestration.
 *
 * Data lives on disk (see electron/storage.ts and learn/files.ts) and is read into memory
 * once at launch; storage modules then read memory synchronously — UI code does not have to
 * await everywhere. So order matters:
 *
 *   loadPlugins()         load plugins per toggle (compile entries, register config pages and
 *                         audio/video sources, see lib/plugins)
 *   bootstrapUsers()      list users/ (create a default user if there are none)
 *   restoreSession()      read the session, check the user still exists, set the current scope
 *   enterUserScope(uid)   read that user's setting.yaml (appearance + AI) and docs/ teaching docs
 *
 * All four must finish before render, otherwise the first frame uses empty config. main.tsx
 * awaits it.
 */

import { refreshAppearance } from './appearance'
import { loadUiLocale, resumePendingAiLocale } from './uiLocale'
import { refreshShortcuts } from './shortcuts'
import { flushCommits, flushCommitsSync, setRoot, setUserScope } from './storage'
import { hydrateUserSettings } from './userSettings'
import { hydrateUsageLog } from '../ai/usageLog'
import { hydrateGroupChat } from '../learn/groupChat'
import { clearTipRequests } from '../learn/tipRequest'
import { hydratePromptFiles } from '../agent/promptFileStore'
import { hydrateAgentSkills } from '../agent/skillStore'
import { hydrateMcpConfig } from '../agent/mcpConfig'
import { hydrateExternalAgents } from '../agent/externalAgentStore'
import { hydrateExternalModules } from './externalModules'
import { t } from '../i18n'
import { bootstrapUsers } from '../user/store'
import { reconcileBackgroundAssets } from '../user/background'
import { restoreSession, type Session } from '../user/session'
import { hydrateLearnStore } from '../learn/store'
import { hydrateAgentSchedules } from '../learn/agentSchedule/store'
import { autoMigrateIfNeeded } from './migration/autoMigrate'
import { loadPlugins } from './plugins'
import { startupMark } from './startupTrace'
import { vfsBus } from '../vfs'
import type { User } from '../user/types'

export interface BootResult {
  users: User[]
  session: Session | null
}

/**
 * Load one user's data (null when logged out, back to neutral defaults).
 * Login, switching user, and logout all go through it — the three swap the same set of things.
 */
export async function enterUserScope(uid: string | null): Promise<void> {
  startupMark('r:scope-start')
  /*
   * All read/write 'relative to the current user' (prompts/, agents/, assets/, …) depends on
   * scopeUid. It used to be set only inside hydrateLearnStore, but the prompt file library and
   * external agent directories load before the learn store — so listUserDir() got an empty array
   * at startup, showing as 'created successfully, everything gone after restart'. Set the scope
   * first, then hydrate in order.
   */
  setUserScope(uid)
  await hydrateUserSettings(uid)
  startupMark('r:settings-done')
  // The usage ledger follows the user (users/{uid}/usage.json): scope switches at the same moment as settings.
  // Persist pending tails here first (leave the old directory's data alone), then clear the cache and read the new one
  await hydrateUsageLog(uid)
  // Group chat history follows the user as well (users/{uid}/group-chat.json, learn/groupChat)
  clearTipRequests()
  await hydrateGroupChat(uid)
  // External agent directories (users/{uid}/agents/*/agent.json) load before the first frame. This also migrates legacy external profiles/prompt-file entries out of setting.yaml and may copy referenced shared prompts into agent directories.
  await hydrateExternalAgents(uid)
  // The shared prompt file library (users/{uid}/prompts/*.xml, legacy .md supported) + agent prompts/ must be ready before the first frame; runs after external migration so copied files are scanned.
  await hydratePromptFiles(uid)
  // External skills (users/{uid}/agents/*/skills/*/SKILL.md): the work prompt injects frontmatter only,
  // scanned before the first frame so they are available synchronously when a work is created
  await hydrateAgentSkills(uid)
  // MCP manifests (users/{uid}/agents/*/mcp.json): the sandbox reads synchronously, so they are cached before the first frame
  await hydrateMcpConfig(uid)
  if (uid) {
    await autoMigrateIfNeeded(uid)
  }
  await hydrateLearnStore(uid)
  // Agent scheduled starts follow the user (users/{uid}/agent-schedules.json, learn/agentSchedule)
  await hydrateAgentSchedules(uid)
  // Design / classroom external TSX components (users/{uid}/doc-design/*.tsx): scanned before the first frame, hot-reload enabled.
  // Must run after hydrateLearnStore: in-user relative paths depend on setUserScope(uid).
  await hydrateExternalModules()
  startupMark('r:learn-done')
  refreshAppearance()
  /*
   * Global background image reconciliation: migrate the base64 background from old settings into
   * assets/, and clean up old files nobody references.
   * It lives here because only this point has all three: settings are loaded (we know which
   * images are referenced), the user scope is set (we know whose assets/ to write into), and the
   * UI has not rendered yet (the first frame should use the new address).
   *
   * **Do not await**: it reads and writes several images, tens of milliseconds at least; the
   * background showing one beat late is imperceptible, but blocking the startup chain is real.
   * After writing, setAppearance notifies subscribers and the UI follows.
   */
  void reconcileBackgroundAssets()
  // Shortcuts follow the user (see lib/shortcuts): loaded with appearance, then read synchronously from memory
  refreshShortcuts()
}

/** Full startup: user → session → that user's data */
export async function bootApp(): Promise<BootResult> {
  startupMark('r:boot-entry')
  // UI language follows the machine (global.yaml): applied before any rendering — the login page needs it too
  await loadUiLocale()
  // Plugins must be installed before the first frame: the top bar 'plugins' list and video-source plugins read the manager directly
  await loadPlugins()
  startupMark('r:plugins-done')
  const users = await bootstrapUsers()
  startupMark('r:users-done')
  const session = await restoreSession()
  startupMark('r:session-done')
  await enterUserScope(session?.userId ?? null)
  // AI settings are now hydrated: finish a saved non-built-in language whose full cache was missing
  void resumePendingAiLocale()
  return { users, session }
}

export type SwitchRootResult =
  | { ok: true; root: string; boot: BootResult }
  | { ok: false; root: string; error: string }

/**
 * Switch the user data directory.
 *
 * The key is order: first persist pending content to the **old** directory, then change the
 * root, then run the startup flow again. The other way around, the queued unpersisted
 * changes would land in the new directory, leaving the old one half-new, half-old.
 *
 * Switching directory means swapping a whole dataset (user list, settings, teaching docs all
 * in it), so bootstrap again afterward: the new directory has no current user, which is
 * normal, and it falls back to the login page. **The old directory's data is untouched.**
 */
export async function switchRoot(dir?: string): Promise<SwitchRootResult> {
  await flushCommits()
  const res = await setRoot(dir)
  if (!res.ok) return { ok: false, root: res.root, error: res.error ?? t('Switch failed') }
  const boot = await bootApp()
  return { ok: true, root: res.root, boot }
}

/* ---------- Last-resort persistence before close ---------- */

let hooksInstalled = false

/**
 * Register the persistence fallback.
 *
 * beforeunload must write synchronously: once the page unloads, the async queue never runs
 * again. Note this only covers 'already queued' entries — useLearnStore queues its own latest
 * state first, and it registers later, so it runs earlier; the order is correct.
 */
function installFlushHooks(): void {
  if (hooksInstalled) return
  // Node-side module evaluation (unit tests / tooling) has no DOM to hook into.
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  hooksInstalled = true

  window.addEventListener('beforeunload', () => flushCommitsSync())
  // Persist once when moving to background / window blur: a desktop app killed outright may not get beforeunload
  const idle = (): void => {
    void flushCommits()
  }
  window.addEventListener('blur', idle)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') idle()
  })

  // Bind listeners for real VFS file changes (from the main process or external edits)
  const filesApi = window.mojiNative?.files ?? window.mojiNative?.base?.files
  if (filesApi?.onChanged) {
    filesApi.onChanged((payload) => {
      vfsBus.notifyExternalChange({
        path: payload.path,
        action: payload.action as 'write' | 'edit' | 'delete',
        content: payload.content,
        source: 'watcher',
      })
    })
  }
}

installFlushHooks()

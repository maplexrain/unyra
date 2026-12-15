/**
 * User settings (`{root}/users/{uid}/setting.yaml`).
 *
 * One file per user, holding two kinds of config: appearance (theme, body font-size factor)
 * and AI (provider, key, default model). Both follow the user, so they share one file and
 * one lifecycle; only the modules are split (lib/appearance, ai/settings), each owning its
 * own slice.
 *
 * Read at startup: lib/boot.ts loads the whole file into memory when the current user loads;
 * afterwards appearance and ai/settings read memory synchronously, so UI code need not
 * await. Writes are 'update memory + schedule persist'.
 */

import { readYaml, scheduleCommit, userRel, writeYaml } from './storage'

export interface UserSettingsFile {
  version: 1
  appearance: unknown
  ai: unknown
  /** Shortcuts whose key was rebound: id → combo string (unrebound ones are not written; defaults live in code) */
  shortcuts: unknown
  /** Voice input (on/off; the model path belongs to the main process) */
  voice: unknown
  /** The tutor's own settings (context-compression threshold, etc.; see agent/settings) */
  agent: unknown
}

export type SettingsKey = 'appearance' | 'ai' | 'shortcuts' | 'voice' | 'agent'

const settingsRel = (uid: string): string => userRel(uid, 'setting.yaml')

let uid: string | null = null
let file: UserSettingsFile = { version: 1, appearance: null, ai: null, shortcuts: null, voice: null, agent: null }
/**
 * Incremented on every load. The cache (ai/settings) uses it to judge whether the in-memory
 * copy has been swapped: when the same uid reloads, the uid does not change, only the
 * revision distinguishes.
 */
let revision = 0

export const settingsUid = (): string | null => uid
export const settingsRevision = (): number => revision

/** Load a user's settings; uid null means logged out, falling back to empty settings */
export async function hydrateUserSettings(nextUid: string | null): Promise<void> {
  uid = nextUid
  revision++
  file = { version: 1, appearance: null, ai: null, shortcuts: null, voice: null, agent: null }
  if (!nextUid) return
  const raw = await readYaml<Partial<UserSettingsFile>>(settingsRel(nextUid))
  if (raw && typeof raw === 'object') {
    file = {
      version: 1,
      appearance: raw.appearance ?? null,
      ai: raw.ai ?? null,
      shortcuts: raw.shortcuts ?? null,
      voice: raw.voice ?? null,
      agent: raw.agent ?? null,
    }
  }
}

/** Read the raw value of one slice synchronously; normalization is that slice's own module's job */
export function readUserSettings(key: SettingsKey): unknown {
  return file[key]
}

/**
 * Update memory and schedule persist. Whole-file overwrite; dropping intermediate states
 * has no side effects.
 *
 * Persist uses the **current snapshot**, not module variables: scheduling is deferred, and
 * the user may switch or another slice may change in the meantime — writing the snapshot
 * guarantees 'this change lands in this user's file'.
 */
export function writeUserSettings(key: SettingsKey, value: unknown): void {
  file = { ...file, [key]: value }
  const owner = uid
  if (!owner) return
  const rel = settingsRel(owner)
  const snapshot = file
  scheduleCommit(`settings:${owner}`, {
    run: async () => {
      await writeYaml(rel, snapshot)
    },
    runSync: () => [{ rel, kind: 'yaml', data: snapshot }],
  })
}

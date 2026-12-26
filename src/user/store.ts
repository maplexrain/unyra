import { emptyProfile, makeUser, type User, type UserProfile } from './types'
import { normalizeProfile } from './profile'
import { ASSETS_DIR, assetUrl } from './assets'
import { AVATAR_FILE_PREFIX, migrateDataUrlAvatar } from './avatar'
import { listDir, readYaml, removePath, userRel, writeYaml } from '../lib/storage'
import { t } from '../i18n'

/**
 * Persistence of user data and the 'data scope'.
 *
 * On-disk layout (root see electron/storage.ts, defaulting to the app data directory in
 * appdata):
 *
 *   {root}/users/{uid}/user.yaml        user info (this file)
 *   {root}/users/{uid}/setting.yaml     user config (appearance + AI, see lib/userSettings)
 *   {root}/users/{uid}/state.json        learn-area UI state
 *   {root}/users/{uid}/assets/…         static resources (avatar etc., see user/assets)
 *   {root}/users/{uid}/docs/…            lesson docs (see learn/files)
 *
 * `assets/` holds **real files** (an avatar is a png); user.yaml records only a short
 * `asset:file-name` address. Previously avatars wrote base64 straight into user.yaml, making
 * that file often hundreds of KB and parsed in full on every launch — this revision fixes
 * that (see the avatar field in user/types). The directory appears **on demand**: a user with
 * no static resources has no such directory on disk.
 *
 * **The user list is the list of directories under users/**: there is no separate index file —
 * the directory is the index, one fewer piece of data to keep in sync. The directory name is
 * the uid, and also the authoritative source for the id in user.yaml.
 *
 * Scope is the per-user isolation mechanism: storage layers (learn/store, ai/settings,
 * lib/appearance) read the current uid synchronously, no parameter passing through layers.
 * There is only this one module-level 'current user' variable; startup order is guaranteed by
 * lib/boot.ts: bootstrapUsers() and restoreSession() first, then load that user's config and
 * lesson docs.
 */

/** In-memory cache of the user list; filled by bootstrapUsers, kept in sync on add/remove/update */
let users: User[] = []

let currentUserId: string | null = null

type UsersListener = () => void
const usersListeners = new Set<UsersListener>()

/**
 * Subscribe to in-memory user-list mutations. The agent's `userInfo.setAvatar` path writes through
 * `updateUser` from outside React, so the UI cannot rely only on its own setState calls.
 */
export function subscribeUsers(listener: UsersListener): () => void {
  usersListeners.add(listener)
  return () => usersListeners.delete(listener)
}

function notifyUsers(): void {
  for (const listener of [...usersListeners]) {
    try {
      listener()
    } catch (error) {
      console.warn('[users] listener failed:', error)
    }
  }
}

/* ---------- Scope ---------- */

export function activeUserId(): string | null {
  return currentUserId
}

/**
 * Switch the current user scope.
 * Only memory is changed: who the 'current user' is decided by the session (see session.ts);
 * nothing is persisted here.
 */
export function setActiveUserScope(userId: string | null): void {
  currentUserId = userId
}

/* ---------- Read / write ---------- */

function normalizeUser(raw: unknown, fallbackId: string): User | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const now = Date.now()
  return {
    id: fallbackId,
    profile: normalizeProfile(r.profile),
    createdAt: typeof r.createdAt === 'number' ? r.createdAt : now,
    updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : now,
  }
}

/**
 * Migrate the legacy base64 avatar into a real file under assets/ (see
 * migrateDataUrlAvatar in user/avatar).
 *
 * **Must run before normalizeProfile**: normalizeAvatar now drops all `data:`, so normalizing
 * first means deleting the user's avatar on the spot — migration would never see it again.
 * So edit on the **raw** yaml, then normalize afterward.
 *
 * On migration failure (write failure, unrecognized data URL shape) the original is returned;
 * the user at least keeps that base64; it is retried on the next launch.
 */
async function migrateAvatarIfNeeded(uid: string, raw: unknown): Promise<unknown> {
  if (!raw || typeof raw !== 'object') return raw
  const r = raw as Record<string, unknown>
  const profile = r.profile
  if (!profile || typeof profile !== 'object') return raw
  const p = profile as Record<string, unknown>
  const avatar = typeof p.avatar === 'string' ? p.avatar.trim() : ''
  if (!/^data:image\//i.test(avatar)) return raw

  const next = await migrateDataUrlAvatar(uid, avatar)
  if (next === avatar) return raw
  const migrated = { ...r, profile: { ...p, avatar: next } }
  // Write the migrated yaml back immediately: the next launch reads the new form, no repeated migration
  await writeYaml(userRelOf(uid), migrated)
  return migrated
}

/** Contents of user.yaml. id matches the directory name: kept for readability; the directory name wins on read-back */
function userDoc(user: User): Record<string, unknown> {
  return {
    version: 1,
    id: user.id,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    profile: user.profile,
  }
}

/**
 * Sweep avatar files no longer referenced under a user's `assets/`.
 *
 * 'No longer referenced' has only two sources: the old file left when switching avatars, and
 * the one uploaded in the dialog but **closed without saving**. Neither should let assets/
 * accumulate; both names carry the `avatar-` prefix, so sweeping by 'prefix + not the one in
 * current use' is precise enough — other things the user placed in assets/ (this directory is
 * not avatar-only) are not touched.
 *
 * Paths here are all **relative to the data root** (`listDir` / `removePath` + `userRel(uid, …)`),
 * not the `*User*` group: at bootstrap the current user is not yet decided, and that group does
 * nothing silently.
 */
async function pruneAvatarAssets(uid: string, keep: string): Promise<void> {
  const entries = await listDir(userRel(uid, ASSETS_DIR))
  for (const e of entries) {
    if (e.dir || !e.name.startsWith(AVATAR_FILE_PREFIX)) continue
    if (assetUrl(e.name) === keep) continue
    await removePath(userRel(uid, ASSETS_DIR, e.name))
  }
}

const userRelOf = (uid: string): string => userRel(uid, 'user.yaml')

async function writeUser(user: User): Promise<void> {
  await writeYaml(userRelOf(user.id), userDoc(user))
}

/**
 * Called once at startup: list users under users/; if there are none (first run), create a
 * default user.
 *
 * The returned list is sorted by creation time — directory listing order is decided by the
 * filesystem and is unstable.
 */
export async function bootstrapUsers(): Promise<User[]> {
  const entries = await listDir('users')
  const dirs = entries.filter((e) => e.dir).map((e) => e.name)

  const loaded: User[] = []
  for (const uid of dirs) {
    const raw = await readYaml<Record<string, unknown>>(userRelOf(uid))
    /*
     * Migrate the avatar first, then normalize (order cannot be reversed, see the note in
     * migrateAvatarIfNeeded). Also sweep old avatars no longer referenced under assets/: users who
     * switched avatars a few times, or the upload closed without saving, leave files there — startup
     * is the one moment that always passes through.
     */
    const migrated = await migrateAvatarIfNeeded(uid, raw)
    // Directory exists but user.yaml cannot be read (hand-deleted, corrupted): accept as a user with an empty profile,
    // at least do not make the person vanish; the file is written back on the next save
    const user = normalizeUser(migrated, uid)
    if (user) {
      await pruneAvatarAssets(uid, user.profile.avatar)
      loaded.push(user)
    }
  }
  loaded.sort((a, b) => a.createdAt - b.createdAt)

  if (loaded.length) {
    users = loaded
    return users
  }

  const user = makeUser({ nickname: t('Local user') })
  await writeUser(user)
  users = [user]
  return users
}

/* ---------- Lookup ---------- */

export function listUsers(): User[] {
  return users
}

export function getUser(id: string): User | null {
  return users.find((u) => u.id === id) ?? null
}

export function userCount(): number {
  return users.length
}

/** Full record of the current user */
export function activeUser(): User | null {
  return currentUserId ? getUser(currentUserId) : null
}

/**
 * Current user's profile. AI calls fetch it at issue time, guaranteeing the latest profile and
 * avoiding passing profile through every component (same usage as loadAiSettings).
 */
export function activeProfile(): UserProfile | null {
  return activeUser()?.profile ?? null
}

/* ---------- Add / remove / update (called by the local UserRepo implementation) ---------- */

/** Create a user: write user.yaml and switch the current scope to the new user (create and use immediately) */
export async function createUser(profile?: Partial<UserProfile>): Promise<User> {
  const user = makeUser(profile)
  await writeUser(user)
  users = [...users, user]
  currentUserId = user.id
  notifyUsers()
  return user
}

export async function updateUser(id: string, patch: Partial<UserProfile>): Promise<User | null> {
  const existing = getUser(id)
  if (!existing) return null
  const merged: User = {
    ...existing,
    // Normalize field by field, to keep invalid values (over-long avatar address, out-of-range age) out of storage
    profile: { ...emptyProfile(), ...normalizeProfile({ ...existing.profile, ...patch }) },
    updatedAt: Date.now(),
  }
  users = users.map((u) => (u.id === id ? merged : u))
  await writeUser(merged)
  notifyUsers()
  // After an avatar switch, the old file is unreferenced (remove it; same-name / external links are unaffected)
  await pruneAvatarAssets(id, merged.profile.avatar)
  return merged
}

export interface RemoveUserResult {
  users: User[]
  activeUserId: string
}

/**
 * Delete a user: remove the whole `users/{uid}/` directory — user.yaml, setting.yaml, lesson
 * docs are all inside, one rm cleans it up.
 *
 * At least one remains: returns null when deleting the last one (the UI should disable it too).
 * If the current user is deleted, the scope switches to the first remaining one automatically.
 */
export async function removeUser(id: string): Promise<RemoveUserResult | null> {
  if (!users.some((u) => u.id === id)) return null
  const remaining = users.filter((u) => u.id !== id)
  if (!remaining.length) return null

  await removePath(userRel(id))
  users = remaining
  const activeUserId = currentUserId === id ? remaining[0].id : (currentUserId ?? remaining[0].id)
  if (currentUserId === id) currentUserId = activeUserId
  notifyUsers()
  return { users: remaining, activeUserId }
}

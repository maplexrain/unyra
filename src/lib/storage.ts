/**
 * Renderer-side persistence entry.
 *
 * App data no longer lives in localStorage; it sits in the user data directory (see
 * electron/storage.ts):
 *
 *   {root}/users/{uid}/user.yaml      user info
 *   {root}/users/{uid}/setting.yaml   user config (appearance + AI)
 *   {root}/users/{uid}/state.json     learning area UI state
 *   {root}/users/{uid}/docs/…         teaching docs (see learn/files.ts)
 *
 * Three conventions:
 * 1. **Read at startup, write as you go.** Load what is needed into memory once at launch
 *    (see lib/boot.ts); storage modules then read memory synchronously — UI code does not
 *    await everywhere.
 * 2. **Writes are async + debounced.** The settings panel calls save on every keystroke;
 *    persisting every time is slow and pointless.
 * 3. **Synchronous fallback before close.** On page unload the async queue cannot make it;
 *    use sendSync to finish the last batch (`flushCommitsSync`), otherwise 'just edited then
 *    closed' loses data.
 *
 * All failures are logged only, never thrown: a disk problem must not interrupt the UI, and
 * the current session's data remains usable.
 */

import { native, type FlushItem, type StorageEntry, type StorageInfo } from './native'

/**
 * Notification that 'a certain user-level text file was just written successfully'.
 *
 * Directories where the disk is the single source of truth (e.g. prompt files under
 * prompts/) need to re-read into memory after saving, but they go through no store, so the
 * write entry itself broadcasts it. Listeners take the user-relative path (`prompts/xx.xml`,
 * legacy `prompts/xx.md` supported) and decide for themselves whether it concerns them.
 */
type UserTextWrittenListener = (rel: string) => void
const userTextWrittenListeners = new Set<UserTextWrittenListener>()

export function onUserTextWritten(listener: UserTextWrittenListener): () => void {
  userTextWrittenListeners.add(listener)
  return () => userTextWrittenListeners.delete(listener)
}

/** Relative path under the user data root */
export function userRel(uid: string, ...segments: string[]): string {
  return ['users', uid, ...segments.filter(Boolean)].join('/')
}

/* ---------- Paths **relative to the user** ---------- */

/**
 * Current user.
 *
 * Renderer-side relative paths come in two kinds; mixing them is an accident:
 * - **relative to data root** (`users/{uid}/docs/…`): the parameter of this module's other
 *   functions, the main process's parameter, and what `userRel(uid, rel)` builds in the
 *   store;
 * - **relative to the current user** (`docs/{goal}/static/…`): what teaching docs, resource
 *   lists, and image references (MessageImage.rel in agent/types) store — they must not know
 *   the uid.
 *
 * Static resources and image bytes once missed this prefix: a 'relative to current user'
 * path was passed straight to this module, so the **file** landed in `{root}/docs/…` while
 * the **list** (via buildDocs → userRel) landed in `{root}/users/{uid}/docs/…` — resources
 * and lists split apart this way. Now user-internal paths all go through the `*User*`
 * wrappers below; the prefix is added once here.
 */
let scopeUid: string | null = null

/** Called by learn/store's hydrate; null when logged out */
export function setUserScope(uid: string | null): void {
  scopeUid = uid
  // Absolute-path conversion depends on the data root: refresh once on login / launch / user switch (async, does not block hydrate)
  void refreshStorageRoot()
}

/** 'Relative to current user' → 'relative to data root'; null when logged out (caller treats as neutral value) */
export function userPath(rel: string): string | null {
  return scopeUid ? userRel(scopeUid, rel) : null
}

/* ---------- Data root: convert 'relative to current user' to an absolute disk path ---------- */

/**
 * Workspace files must open in a **local tab** (TabRef.path means an absolute disk path;
 * LocalDoc reads/writes the real file through it), while the workspace rel only has the
 * 'relative to current user' form — the data root ({root}) and uid sit in between. The data
 * root can only be queried via IPC (storage.info); it is pulled once and cached here:
 * refreshed on setUserScope (launch / login) and after switching storage location.
 */

let cachedRoot: string | null = null

/** Pull and remember the data root; null when unavailable (userAbsPath then gives a neutral failure) */
export async function refreshStorageRoot(): Promise<void> {
  try {
    cachedRoot = (await native().storage.info()).root || null
  } catch {
    cachedRoot = null
  }
}

/**
 * 'Relative to current user' → absolute disk path ({root}/users/{uid}/{rel}).
 * Null when logged out, or the data root has not been pulled yet (first beats of launch) —
 * caller treats as neutral value; available synchronously (click / dropped-chip open are
 * sync chains); refresh via refreshStorageRoot. Any `..` in rel is rejected: this path
 * becomes a real file path, there must be no directory-traversal hole.
 */
export function userAbsPath(rel: string): string | null {
  if (!cachedRoot || !scopeUid) return null
  const segs = rel.split('/').filter(Boolean)
  if (!segs.length || segs.some((s) => s === '..')) return null
  return [cachedRoot.replace(/[\\/]+$/, ''), 'users', scopeUid, ...segs].join('/')
}

/**
 * **Comparison key** for disk paths: normalize to forward slashes before comparing (not
 * persisted, not sent to the main process; only for 'is this the same file as last time'
 * checks).
 *
 * Why it is needed: a workspace internal file's absolute path is the **mixed shape** built
 * by userAbsPath (backslash root + slash tail), while the path reported by the main process
 * watcher is path.join's **native shape** (all backslashes on Windows) — same file, two
 * spellings, straight equality never matches. Without this step, 'external delete / edit the
 * file, tab does not react' comes from here.
 */
export function diskPathKey(p: string): string {
  return p.replace(/\\/g, '/')
}

/**
 * The **common prefix** of the user directory ({root}/users/{uid}): the reverse-lookup
 * direction for userAbsPath. Null when logged out / data root not pulled, same as
 * userAbsPath.
 */
export function userAbsPrefix(): string | null {
  if (!cachedRoot || !scopeUid) return null
  return [cachedRoot.replace(/[\\/]+$/, ''), 'users', scopeUid].join('/')
}

/**
 * Absolute root directory of the current data storage. Null when not ready or not selected.
 */
export function storageRoot(): string | null {
  return cachedRoot
}

/**
 * Resolve a 'relative to data root' path to the host's real absolute path ({root}/{rel},
 * e.g. users/…). Any `..` in rel is rejected, to prevent traversal.
 */
export function storageAbsPath(rel: string): string | null {
  if (!cachedRoot) return null
  const clean = rel.replace(/\\/g, '/')
  const segs = clean.split('/').filter(Boolean)
  if (!segs.length || segs.some((s) => s === '..')) return null
  return [cachedRoot.replace(/[\\/]+$/, ''), ...segs].join('/')
}


/* ---------- Basic read/write ---------- */

export async function storageInfo(): Promise<StorageInfo> {
  return native().storage.info()
}

export async function setRoot(dir?: string): Promise<{ ok: boolean; root: string; error?: string }> {
  const r = await native().storage.setRoot(dir)
  if (r.ok && r.root) cachedRoot = r.root
  return r
}

export async function pickRoot(): Promise<{ ok: boolean; canceled?: boolean; root?: string; error?: string }> {
  const r = await native().storage.pickRoot()
  if (r.ok && r.root) cachedRoot = r.root
  return r
}

/**
 * A file that kept its byte length but lost its content: every byte is 0x00.
 *
 * That is not a JSON/encoding bug but the signature of an unclean shutdown — NTFS committed the
 * file's size/allocation from the journal while the data blocks never reached the disk (see the
 * fsync note in electron/storage/files.ts). Reading it as "" would silently replace the user's
 * document with a blank one, and every later parse error would look like a syntax bug; detect it
 * once, say what it is, and let callers treat the file as missing so it can be rebuilt.
 *
 * No JSON, YAML or Markdown file legitimately starts with NUL, so the first byte is enough.
 */
export function isZeroFilled(text: string): boolean {
  return text.length > 0 && text.charCodeAt(0) === 0
}

/** Read text; null if absent */
export async function readText(rel: string): Promise<string | null> {
  try {
    const read = native().storage?.read
    if (typeof read !== 'function') return null
    const res = await read(rel)
    if (!res.ok) {
      console.warn('[storage] Read failed:', rel, res.error)
      return null
    }
    if (res.content && isZeroFilled(res.content)) {
      console.warn('[storage] File content is all zeros (likely an abnormal shutdown / power loss not flushed; treated as empty):', rel)
      return null
    }
    return res.content
  } catch {
    return null
  }
}

export async function readYaml<T>(rel: string): Promise<T | null> {
  const res = await native().storage.readYaml(rel)
  if (!res.ok) {
    console.warn('[storage] Read failed:', rel, res.error)
    return null
  }
  return (res.data ?? null) as T | null
}

/** Read JSON; null if absent or corrupt */
export async function readJson<T>(rel: string): Promise<T | null> {
  const text = await readText(rel)
  if (!text) return null
  try {
    return JSON.parse(text) as T
  } catch (err) {
    // Parse failure = the file was likely truncated (legacy from the non-atomic-write era, or a disk problem):
    // log the error object too, so there is a clue for fixing the data
    console.warn('[storage] JSON parse failed:', rel, err)
    return null
  }
}

export async function writeText(rel: string, content: string): Promise<boolean> {
  const res = await native().storage.write(rel, content)
  if (!res.ok) console.warn('[storage] Write failed:', rel, res.error)
  return res.ok
}

export async function writeYaml(rel: string, data: unknown): Promise<boolean> {
  const res = await native().storage.writeYaml(rel, data)
  if (!res.ok) console.warn('[storage] Write failed:', rel, res.error)
  return res.ok
}

/** Write JSON. Structured data uses JSON, config uses YAML, matching their file extensions */
export async function writeJson(rel: string, data: unknown): Promise<boolean> {
  return writeText(rel, `${JSON.stringify(data, null, 2)}\n`)
}

/**
 * Write an image. Content passes as a base64 data URL; what persists is the real binary (see
 * writeImage in electron/storage.ts), trading 33% transfer size for 'a png that opens on
 * double-click in the data directory'.
 */
export async function writeImage(rel: string, dataUrl: string): Promise<boolean> {
  const res = await native().storage.writeImage(rel, dataUrl)
  if (!res.ok) console.warn('[storage] Image write failed:', rel, res.error)
  return res.ok
}

/** Read an image as a data URL; null if the file does not exist */
export async function readImage(rel: string): Promise<string | null> {
  const res = await native().storage.readImage(rel)
  if (!res.ok) {
    console.warn('[storage] Image read failed:', rel, res.error)
    return null
  }
  return res.dataUrl
}

/**
 * Write binary of any extension (resource library). Separate from writeImage: that channel
 * accepts only images by extension whitelist; this one has no type limit (see writeBinary in
 * electron/storage.ts). Content is also a base64 data URL; what persists is still the real
 * binary.
 */
export async function writeBinary(rel: string, dataUrl: string): Promise<boolean> {
  const res = await native().storage.writeBinary(rel, dataUrl)
  if (!res.ok) console.warn('[storage] Resource write failed:', rel, res.error)
  return res.ok
}

/** Read binary of any extension as a data URL; null if absent, mime inferred from the extension */
export async function readBinary(rel: string): Promise<string | null> {
  const res = await native().storage.readBinary(rel)
  if (!res.ok) {
    console.warn('[storage] Resource read failed:', rel, res.error)
    return null
  }
  return res.dataUrl
}

export async function listDir(rel: string): Promise<StorageEntry[]> {
  const res = await native().storage.list(rel)
  if (!res.ok) {
    console.warn('[storage] List directory failed:', rel, res.error)
    return []
  }
  return res.entries
}

/** Delete a file or a whole directory (user-level cleanup) */
export async function removePath(rel: string): Promise<boolean> {
  const res = await native().storage.remove(rel)
  if (!res.ok) console.warn('[storage] Delete failed:', rel, res.error)
  return res.ok
}

/**
 * Create a directory (parent directories created along the way).
 * The main process rejects an existing same-name file / directory (creating means 'one more
 * thing', not silent merge); this returns false and the caller gives a plain message.
 */
export async function mkdir(rel: string): Promise<boolean> {
  const res = await native().storage.mkdir(rel)
  if (!res.ok) console.warn('[storage] Make directory failed:', rel, res.error)
  return res.ok
}

/**
 * Move a file or whole directory.
 *
 * On rename (heading change), use it to move the node directory's resources to the new
 * location: doc save works by 'write new path, delete old path', and the old-path deletion
 * is recursive — without moving them first, static assets disappear with the old directory
 * (see movePath in electron/storage.ts). The main process rejects when the target exists
 * (deleting nothing); this returns false and the caller logs a warning.
 */
export async function movePath(from: string, to: string): Promise<boolean> {
  const res = await native().storage.move(from, to)
  if (!res.ok) console.warn('[storage] Move failed:', from, '→', to, res.error)
  return res.ok
}

/** Two paths relative to the current user directory (user-internal wrapper for movePath, used by workspace drag-copy) */
export async function copyUserPath(from: string, to: string): Promise<boolean> {
  const a = userPath(from)
  const b = userPath(to)
  return a && b ? copyPath(a, b) : false
}

/** Copy a file or whole directory (workspace drag's Ctrl branch). The main process rejects when the target exists; this returns false */
export async function copyPath(from: string, to: string): Promise<boolean> {
  const res = await native().storage.copy(from, to)
  if (!res.ok) console.warn('[storage] Copy failed:', from, '→', to, res.error)
  return res.ok
}

/**
 * Locate a file in the system file manager (the knowledge node context menu's 'Open in
 * Explorer'). Returns whether it succeeded — failures are only surfaced, not thrown: a disk
 * matter must not interrupt the UI.
 */
/**
 * Locate a file by **absolute path** in the system file manager ('open containing folder'
 * after export).
 *
 * One difference from revealPath: that takes a relative path under the data root; this takes a
 * path the user picked themselves in the native dialog — it is of course outside the data
 * directory, and its extension need not be md.
 */
export async function revealLocalFile(abs: string): Promise<boolean> {
  if (!abs.trim()) return false
  const r = await native().local.reveal(abs)
  return r.ok
}

export async function revealPath(rel: string): Promise<boolean> {
  const res = await native().storage.reveal(rel)
  if (!res.ok) {
    console.warn('[storage] Locate failed:', rel, res.error)
    return false
  }
  return true
}

/** Recursively list all files under a directory (path relative to the root) */
export async function listFilesRecursive(rel: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await listDir(dir)) {
      const child = `${dir}/${entry.name}`
      if (entry.dir) await walk(child)
      else out.push(child)
    }
  }
  await walk(rel)
  return out
}

/* ---------- Session (appdata, machine-local) ---------- */

export async function readSessionFile<T>(): Promise<T | null> {
  const res = await native().storage.readSession()
  return res.ok ? ((res.data ?? null) as T | null) : null
}

export async function writeSessionFile(data: unknown): Promise<boolean> {
  const res = await native().storage.writeSession(data)
  if (!res.ok) console.warn('[storage] Session write failed:', res.error)
  return res.ok
}

/* ---------- Commit scheduling ---------- */

/**
 * One 'write a file into its intended shape'. Two versions: the usual async one, and the
 * sync one before close.
 *
 * Why not a simple 'write string': saving a teaching doc touches several files at once
 * (add, change, delete); what to write is known only at persist time, so this stores an
 * action, not content.
 */
export interface Commit {
  run(): Promise<void>
  runSync(): FlushItem[]
}

const WRITE_DELAY = 320

interface PendingCommit {
  timer: number
  /** After the delay, if the browser supports idle callbacks, use this handle to move synchronous serialization out of the interaction frame */
  idle?: number
  commit: Commit
}

const pending = new Map<string, PendingCommit>()

/** requestIdleCallback may be absent in Electron/old kernels; fall back to this round's timer */
function requestIdle(fn: () => void): number | null {
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number
    cancelIdleCallback?: (id: number) => void
  }
  return w.requestIdleCallback ? w.requestIdleCallback(fn, { timeout: 1200 }) : null
}

function cancelIdle(id: number | undefined): void {
  if (id === undefined) return
  const w = window as Window & { cancelIdleCallback?: (id: number) => void }
  w.cancelIdleCallback?.(id)
}

/**
 * Schedule one commit. Repeated calls with the same key keep only the last one — the caller
 * passes the 'current full state' each time; overwriting writes, dropping intermediate
 * states has no side effects.
 *
 * It does not serialize right away: JSON.stringify runs on the main thread; if it hits a tab
 * switch / drag, it becomes that frame's long task. Hand it to requestIdleCallback first,
 * interaction frames take priority.
 */
export function scheduleCommit(key: string, commit: Commit, delay = WRITE_DELAY): void {
  const prev = pending.get(key)
  if (prev) {
    window.clearTimeout(prev.timer)
    cancelIdle(prev.idle)
  }
  const timer = window.setTimeout(() => {
    const run = () => {
      // flushCommits may have written and cleared this entry first; do not rerun it here
      if (!pending.has(key)) return
      pending.delete(key)
      void commit.run().catch((err) => console.warn('[storage] Flush to disk failed:', key, err))
    }
    const idle = requestIdle(run)
    if (idle !== null) {
      const cur = pending.get(key)
      if (cur) cur.idle = idle
    } else {
      run()
    }
  }, delay)
  pending.set(key, { timer, commit })
}

/** Persist pending content immediately (used on user switch, manual save) */
export async function flushCommits(): Promise<void> {
  const items = [...pending.values()]
  pending.clear()
  for (const { timer, idle, commit } of items) {
    window.clearTimeout(timer)
    cancelIdle(idle)
    try {
      await commit.run()
    } catch (err) {
      console.warn('[storage] Flush to disk failed:', err)
    }
  }
}

/**
 * Synchronous persist: called before page unload.
 * sendSync goes through the main process's synchronous write — queuing would be too late
 * now.
 */
export function flushCommitsSync(): void {
  const items = [...pending.values()]
  if (!items.length) return
  pending.clear()
  const payload: FlushItem[] = []
  for (const { timer, idle, commit } of items) {
    window.clearTimeout(timer)
    cancelIdle(idle)
    try {
      payload.push(...commit.runSync())
    } catch (err) {
      console.warn('[storage] Sync flush failed:', err)
    }
  }
  if (!payload.length) return
  try {
    const res = native().storage.flush(payload)
    if (!res.ok) console.warn('[storage] Sync flush did not fully succeed:', res.failed)
  } catch (err) {
    console.warn('[storage] Sync flush failed:', err)
  }
}

/* ---------- User-internal read/write: paths passed in are 'relative to current user' ---------- */

/**
 * This group's parameters are all relative to the **current user directory** (`docs/…`);
 * the prefix is added by userPath. Everything in learn/* that reads/writes disk using a
 * resource list or image reference path must go through this group — calling the functions
 * above directly writes into `{root}/docs/…` (that is why resources and lists split apart).
 * When logged out, return neutral values uniformly: read null/empty array, write false.
 */

export async function readUserText(rel: string): Promise<string | null> {
  const p = userPath(rel)
  return p ? readText(p) : null
}

export async function writeUserText(rel: string, content: string): Promise<boolean> {
  const p = userPath(rel)
  if (!p) return false
  const ok = await writeText(p, content)
  if (ok) for (const listener of userTextWrittenListeners) listener(rel)
  return ok
}

export async function readUserJson<T>(rel: string): Promise<T | null> {
  const text = await readUserText(rel)
  if (!text) return null
  try {
    return JSON.parse(text) as T
  } catch (err) {
    console.warn('[storage] User JSON parse failed:', rel, err)
    return null
  }
}

export async function writeUserJson(rel: string, data: unknown): Promise<boolean> {
  return writeUserText(rel, `${JSON.stringify(data, null, 2)}\n`)
}

export async function readUserImage(rel: string): Promise<string | null> {
  const p = userPath(rel)
  return p ? readImage(p) : null
}

export async function writeUserImage(rel: string, dataUrl: string): Promise<boolean> {
  const p = userPath(rel)
  return p ? writeImage(p, dataUrl) : false
}

export async function readUserBinary(rel: string): Promise<string | null> {
  const p = userPath(rel)
  return p ? readBinary(p) : null
}

export async function writeUserBinary(rel: string, dataUrl: string): Promise<boolean> {
  const p = userPath(rel)
  return p ? writeBinary(p, dataUrl) : false
}

export async function listUserDir(rel: string): Promise<StorageEntry[]> {
  const p = userPath(rel)
  return p ? listDir(p) : []
}

export async function removeUserPath(rel: string): Promise<boolean> {
  const p = userPath(rel)
  return p ? removePath(p) : false
}

export async function mkdirUserPath(rel: string): Promise<boolean> {
  const p = userPath(rel)
  return p ? mkdir(p) : false
}

/**
 * Ensure the user directory exists (idempotent).
 *
 * `mkdir` fails on 'already exists' (workspace new-folder needs a name-collision prompt), but
 * startup directory prep only cares whether it ends up present. Try creating first; on
 * failure, list the directory once to confirm it really is a directory; existing ones print
 * no warning, avoiding a fake error on every launch.
 */
export async function ensureUserDir(rel: string): Promise<boolean> {
  const p = userPath(rel)
  if (!p) return false
  const res = await native().storage.mkdir(p)
  if (res.ok) return true
  const listed = await native().storage.list(p)
  if (listed.ok) return true
  console.warn('[storage] Make directory failed:', p, res.error)
  return false
}

export async function moveUserPath(from: string, to: string): Promise<boolean> {
  const a = userPath(from)
  const b = userPath(to)
  return a && b ? movePath(a, b) : false
}

/** Locate a user-internal file in the system file manager */
export async function revealUserPath(rel: string): Promise<boolean> {
  const p = userPath(rel)
  return p ? revealPath(p) : false
}


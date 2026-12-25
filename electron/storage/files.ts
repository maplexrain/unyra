/**
 * Owns text read/write and path validation inside the data directory: relative path resolution
 * (out-of-bounds rejected), read / write, move (rename), delete, directory listing, locating in the
 * system file manager, and YAML plus machine-local session files.
 */
import { shell } from 'electron'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
// The message function here is called tr; the const t = target(rel) everywhere below would shadow it
import { t as tr } from '../i18n'
import { markLocalOwnWrite } from './local'
import { currentRoot, errText, isMissing, sessionPath, type ReadResult, type Result } from './settings'

/* ---------- Path validation ---------- */

/**
 * Resolve a relative path inside root; out-of-bounds returns null.
 *
 * Check segment by segment rather than by string prefix — cases like `root/../x` only surface after
 * resolve.
 */
export function resolveInside(root: string, rel: unknown): string | null {
  if (typeof rel !== 'string' || rel.includes('\0')) return null
  const clean = rel.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
  if (/^[a-zA-Z]:/.test(clean)) return null
  const segments = clean ? clean.split('/') : []
  if (segments.some((s) => !s || s === '.' || s === '..')) return null
  const base = path.resolve(root)
  const full = segments.length ? path.resolve(base, ...segments) : base
  if (full !== base && !full.startsWith(base + path.sep)) return null
  return full
}

/** Unified input validation: return an error result on invalid input instead of throwing at the IPC boundary */
export function target(rel: unknown): { full: string } | { error: string } {
  const full = resolveInside(currentRoot(), rel)
  return full ? { full } : { error: tr('Invalid path') }
}

/* ---------- Read / write ---------- */

export async function readText(rel: unknown): Promise<ReadResult> {
  const t = target(rel)
  if ('error' in t) return { ok: false, error: t.error }
  try {
    return { ok: true, content: await fsp.readFile(t.full, 'utf-8') }
  } catch (err) {
    // A missing file is normal (first run, newly created user); treat it as "empty", not an error
    if (isMissing(err)) return { ok: true, content: null }
    return { ok: false, error: errText(err) }
  }
}

/**
 * Atomic write: first drop a temp file in the same directory, then rename into place.
 *
 * With direct writeFile overwriting the old file, a process that dies mid-write (force kill, power
 * loss, crash) leaves half a state.json — next startup cannot parse it and treats the whole state as
 * empty: teaching docs can be parsed back from docs/, but **things that live only in state.json
 * (favorites, conversations, tab layout) are all lost**, and the next save overwrites the old on-disk
 * data too. rename within the same directory is same-volume and atomic by itself.
 *
 * Temp names carry a sequence number (not a fixed full + '.tmp'): even if some write bypasses the queue
 * below, two writes do not share one temp file and move each other's away.
 */
let tmpSeq = 0

async function atomicWrite(full: string, content: string): Promise<void> {
  const tmp = `${full}.${process.pid}.${++tmpSeq}.tmp`
  /*
   * Write, then **flush the data to the device** before the rename.
   *
   * Atomicity alone is not durability: the rename is a metadata operation, so NTFS can commit the new
   * name and length while the file's data blocks are still only in the page cache. An unclean
   * shutdown (power loss, forced kill, VM snapshot/restore) then leaves a file of exactly the right
   * size filled entirely with NUL bytes — which no atomicity trick can undo, because the old content
   * has already been replaced. Seen on 2026-12-23: one goal's manifest.json, chat.json (1.4 MB) and
   * four node files were all zeros at the same mtime. fsync costs a few ms per write and turns that
   * into "old content or new content, never zeros".
   */
  const handle = await fsp.open(tmp, 'w')
  try {
    await handle.writeFile(content, 'utf-8')
    // Exotic filesystems (some network drives) reject fsync; the rename below is still atomic there.
    await handle.sync().catch(() => {})
  } finally {
    await handle.close()
  }
  try {
    await fsp.rename(tmp, full)
  } catch (err) {
    // Some filesystems / antivirus locking make rename fail on an existing target: fall back to "delete then rename",
    // the only lost window is the instant when the finished temp file waits to be put in place
    if (!isMissing(err)) {
      try {
        await fsp.rm(full, { force: true })
        await fsp.rename(tmp, full)
        return
      } catch (err2) {
        await fsp.rm(tmp, { force: true }).catch(() => {})
        throw err2
      }
    }
    await fsp.rm(tmp, { force: true }).catch(() => {})
    throw err
  }
}

/*
 * Writes to the same target file are **queued serially**: when two writes hit the same file, the earlier
 * rename moves the temp file away and the later rename gets ENOENT — high-frequency writes like
 * reading-tick.json / state.json hit this most easily, showing as a console string of "write failed …
 * rename … ENOENT", with the later content dropped. The chain only cares whether the previous write
 * finished: it continues queued even if the previous failed (this one writes as usual; its own failure
 * reports itself).
 */
const writeChains = new Map<string, Promise<unknown>>()

export async function writeText(rel: unknown, content: unknown): Promise<Result> {
  const t = target(rel)
  if ('error' in t) return { ok: false, error: t.error }
  const run = async (): Promise<Result> => {
    try {
      await fsp.mkdir(path.dirname(t.full), { recursive: true })
      await atomicWrite(t.full, typeof content === 'string' ? content : '')
      /*
       * Written by the app itself: record it for the external-change watcher (see ownWriteAt in local) —
       * this file may have an open tab (local files and files-area files all go through this
       * storage channel); without the note the watcher would echo this save back as an "external change"
       * and remount the tab for nothing (the source view scroll position would jump along). The
       * local:write path records the same note (in its own read/write).
       */
      markLocalOwnWrite(t.full)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: errText(err) }
    }
  }
  const prev = writeChains.get(t.full) ?? Promise.resolve()
  const job = prev.then(run, run)
  writeChains.set(t.full, job)
  // Final cleanup: when this chain finishes and no new write attaches, remove the handle from the table (prevent unbounded Map growth)
  void job.finally(() => {
    if (writeChains.get(t.full) === job) writeChains.delete(t.full)
  })
  return job
}

/* ---------- Move (for rename) ---------- */

/**
 * Validate both ends of a move. Both must be inside the data root, and:
 *
 * - source or target is the root itself: moving the whole data directory is meaningless, only turning
 *   root into an empty shell;
 * - both ends identical: treat as **nothing happened** rather than erroring — renaming to the same name
 *   (title unchanged) is perfectly possible on the caller side; an error would make it think it messed
 *   something up;
 * - target inside source: rename itself fails (EINVAL); blocking early is to give a human-readable
 *   message.
 *
 * The whole move path performs no delete at all (see movePath); otherwise these cases would really
 * destroy data.
 */
export function moveTargets(
  fromRel: unknown,
  toRel: unknown,
): { from: string; to: string; noop: boolean } | { error: string } {
  const from = resolveInside(currentRoot(), fromRel)
  const to = resolveInside(currentRoot(), toRel)
  if (!from || !to) return { error: tr('Invalid path') }
  const root = path.resolve(currentRoot())
  if (from === root) return { error: tr("The data root directory can't be moved") }
  if (to === root) return { error: tr("The destination can't be the data root directory") }
  if (from === to) return { from, to, noop: true }
  if (from.startsWith(to + path.sep)) return { error: tr('The destination directory can\'t be inside the source directory') }
  return { from, to, noop: false }
}

/**
 * Move a file or whole directory.
 *
 * Why it is needed: **changing a title = renaming the directory**, while document save goes through a
 * "write new path, delete old path" diff comparison (see diffDocs in src/learn/files.ts); deletes
 * converge to the directory level, and the main process deletes recursively. Library binaries are
 * outside that diff comparison's view (the snapshot records text files only); if not moved first they
 * are taken away by the old directory's deletion — the user changes a node title and the material is
 * gone.
 *
 * Uses same-volume fsp.rename: both ends are inside the data root, so they are same-volume; no
 * cross-device copy fallback is needed.
 *
 * **Fail outright if the target already exists; never delete first.** What gets moved here is often a
 * whole directory like static / images, and the target may already contain things (left from a previous
 * rename, or copied in by the user) — deleting them to complete this rename costs far more than "this
 * move failed". After ok:false the caller logs a warning and the resource stays in place: keeping it
 * beats losing it. (Windows rename itself refuses to overwrite an existing target, so this rule matches
 * platform behavior.)
 */
export async function movePath(fromRel: unknown, toRel: unknown): Promise<Result> {
  const m = moveTargets(fromRel, toRel)
  if ('error' in m) return { ok: false, error: m.error }
  if (m.noop) return { ok: true }
  try {
    /*
     * Whether the target exists must be checked ourselves: POSIX rename silently overwrites a
     * **same-name file**, so we cannot rely on it to block; on Windows it fails, and the two behaviors
     * differ.
     */
    const taken = await fsp
      .access(m.to)
      .then(() => true)
      .catch(() => false)
    if (taken) return { ok: false, error: tr('The destination already exists') }
    // A rename creates a whole new directory level (the parent directory of the new title may not exist yet)
    await fsp.mkdir(path.dirname(m.to), { recursive: true })
    await fsp.rename(m.from, m.to)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

/**
 * Copy a file or whole directory (the Ctrl branch of workspace drag; see wsActions.transfer in
 * LearnWorkspace). Refuse outright if the target exists (the caller avoids name clashes first; a real
 * clash means concurrency — fail rather than overwrite); directories are copied recursively whole via
 * fsp.cp.
 */
export async function copyPath(fromRel: unknown, toRel: unknown): Promise<Result> {
  const m = moveTargets(fromRel, toRel)
  if ('error' in m) return { ok: false, error: m.error }
  if (m.noop) return { ok: false, error: tr('The source and destination are the same file') }
  try {
    const taken = await fsp
      .access(m.to)
      .then(() => true)
      .catch(() => false)
    if (taken) return { ok: false, error: tr('The destination already exists') }
    await fsp.mkdir(path.dirname(m.to), { recursive: true })
    await fsp.cp(m.from, m.to, { recursive: true, errorOnExist: true, force: false })
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

export async function removePath(rel: unknown): Promise<Result> {
  const t = target(rel)
  if ('error' in t) return { ok: false, error: t.error }
  // The root directory itself cannot be deleted
  if (t.full === path.resolve(currentRoot())) return { ok: false, error: tr("The data root directory can't be deleted") }
  try {
    await fsp.rm(t.full, { recursive: true, force: true })
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

/**
 * Create a directory.
 *
 * **Refuse** if a same-name file or directory exists (creation wants "one more thing"; silent merging
 * would look like success); create missing parent directories along the way — on first creation in the
 * workspace, the target root directory may not be on disk yet.
 */
export async function mkdirPath(rel: unknown): Promise<Result> {
  const t = target(rel)
  if ('error' in t) return { ok: false, error: t.error }
  try {
    await fsp.access(t.full)
    return { ok: false, error: tr('A file or directory with the same name already exists') }
  } catch {
    // Proceed only if it does not exist
  }
  try {
    await fsp.mkdir(t.full, { recursive: true })
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

export async function listDir(rel: unknown): Promise<
  { ok: true; entries: Array<{ name: string; dir: boolean }> } | { ok: false; error: string }
> {
  const t = target(rel)
  if ('error' in t) return { ok: false, error: t.error }
  try {
    const dirents = await fsp.readdir(t.full, { withFileTypes: true })
    return {
      ok: true,
      entries: dirents.map((d) => ({ name: d.name, dir: d.isDirectory() })),
    }
  } catch (err) {
    if (isMissing(err)) return { ok: true, entries: [] }
    return { ok: false, error: errText(err) }
  }
}

/**
 * Reveal a file in the system file manager.
 *
 * Only the main process has shell access, so the renderer can only "request" this. The path also goes
 * through resolveInside: only things inside the data root can be opened; a hand-edited path cannot lead
 * the file manager to C:\Windows.
 *
 * If the file is not on disk yet (newly created node, inside the debounced write window), fall back to
 * opening its deepest existing ancestor directory — better than nothing.
 */
export async function revealPath(rel: unknown): Promise<Result> {
  const t = target(rel)
  if ('error' in t) return { ok: false, error: t.error }

  const exists = await fsp
    .access(t.full)
    .then(() => true)
    .catch(() => false)
  if (exists) {
    shell.showItemInFolder(t.full)
    return { ok: true }
  }

  const base = path.resolve(currentRoot())
  let dir = path.dirname(t.full)
  while (dir.startsWith(base) && dir !== path.dirname(dir)) {
    const dirExists = await fsp
      .access(dir)
      .then(() => true)
      .catch(() => false)
    if (dirExists) {
      const err = await shell.openPath(dir)
      return err ? { ok: false, error: err } : { ok: true }
    }
    dir = path.dirname(dir)
  }
  return { ok: false, error: tr("The file hasn't been written to disk yet") }
}

/** Read YAML. Parsing stays in the main process: format details live in one place; the renderer gets a plain object */
export async function readYaml(rel: unknown): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  const res = await readText(rel)
  if (!res.ok) return res
  if (res.content === null) return { ok: true, data: null }
  try {
    return { ok: true, data: parseYaml(res.content) ?? null }
  } catch (err) {
    return { ok: false, error: tr("Couldn't parse the YAML: {0}", errText(err)) }
  }
}

/**
 * Write YAML. lineWidth: 0 disables wrapping — wrapping would split long Base64 (avatar) and URLs
 * across lines, hard to read and easy to break when editing by hand.
 */
export async function writeYaml(rel: unknown, data: unknown): Promise<Result> {
  let text: string
  try {
    text = stringifyYaml(data ?? null, { lineWidth: 0 })
  } catch (err) {
    return { ok: false, error: tr("Couldn't serialize the YAML: {0}", errText(err)) }
  }
  return writeText(rel, text)
}

/* ---------- Session (machine-local) ---------- */

export async function readSession(): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  try {
    const raw = await fsp.readFile(sessionPath(), 'utf-8')
    return { ok: true, data: JSON.parse(raw) }
  } catch (err) {
    if (isMissing(err)) return { ok: true, data: null }
    // A corrupted session is treated as logged out, without interrupting startup
    return { ok: true, data: null }
  }
}

export async function writeSession(data: unknown): Promise<Result> {
  try {
    await fsp.mkdir(path.dirname(sessionPath()), { recursive: true })
    if (data === null || data === undefined) await fsp.rm(sessionPath(), { force: true })
    else await fsp.writeFile(sessionPath(), JSON.stringify(data, null, 2), 'utf-8')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

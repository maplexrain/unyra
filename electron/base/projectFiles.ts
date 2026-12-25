/**
 * File-operation implementation for project node paths (project:fs; contract comments in shared/ipc).
 *
 * The only difference from base.files is the **authorization model**. base.files uses "data root +
 * user-approved allowlist"; here it is "declaration = authorization" — each call carries a roots list
 * (declared project roots the renderer reads fresh from the store), and the request path, after
 * resolve, must fall inside some root before it executes. The renderer has one gate (learn/ops/project);
 * this is the second: the two share no state, and path changes / node deletions take effect on the
 * next turn.
 *
 * No realpath re-check (same level as base.files): symlinks inside project directories are treated
 * as ordinary content — frontend project node_modules are full of links, and blocking them as
 * "authorization portals" would break the "full access" semantics. The authorized root is what the
 * user set by hand on the node; the boundary follows it.
 */
import fsp from 'node:fs/promises'
import fs from 'node:fs'
import path from 'node:path'
import type {
  BaseFileEntry,
  BaseFileStat,
  ProjectFsResult,
} from '../../shared/ipc'

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** Whether the resolved path falls inside an authorized root (equality counts — the root itself is an operable target) */
function withinRoots(resolved: string, roots: string[]): boolean {
  for (const raw of roots) {
    const root = path.resolve(raw)
    const rel = path.relative(root, resolved)
    if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) return true
  }
  return false
}

/** Main entry: validate and dispatch by op. All fs operations accept only resolved paths; raw strings never reach fs. */
export async function projectFsRun(req: unknown): Promise<ProjectFsResult> {
  if (!req || typeof req !== 'object') return { ok: false, error: 'The project:fs request is empty' }
  const o = req as Record<string, unknown>
  const roots = Array.isArray(o.roots) ? o.roots.map(String).filter((x) => x.trim()) : []
  if (!roots.length) {
    return { ok: false, error: 'No declared project paths (roots is empty): create a project node in the graph and set its path first' }
  }
  const op = String(o.op ?? '')
  const rawPath = String(o.path ?? '')
  if (!rawPath) return { ok: false, error: 'path cannot be empty' }
  const resolved = path.resolve(rawPath)
  if (!withinRoots(resolved, roots)) {
    return { ok: false, error: 'The path is outside the declared project roots (' + roots.join(', ') + '): ' + resolved }
  }

  try {
    switch (op) {
      case 'list':
        return await listOp(resolved)
      case 'stat':
        return await statOp(resolved)
      case 'read':
        return await readOp(resolved, o)
      case 'write':
        return await writeOp(resolved, o, roots)
      case 'edit':
        return await editOp(resolved, o)
      case 'mkdir':
        await fsp.mkdir(resolved, { recursive: true })
        return { ok: true, op: 'mkdir', path: resolved }
      case 'move':
        return await moveOp(resolved, o, roots)
      case 'copy':
        return await copyOp(resolved, o, roots)
      case 'delete':
        return await deleteOp(resolved)
      default:
        return { ok: false, error: 'Unknown operation "' + op + '": supported: list / stat / read / write / edit / mkdir / move / copy / delete' }
    }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

async function listOp(dir: string): Promise<ProjectFsResult> {
  const dirents = await fsp.readdir(dir, { withFileTypes: true })
  const entries: BaseFileEntry[] = await Promise.all(
    dirents.map(async (d) => {
      let size = 0
      let mtimeMs = 0
      try {
        const s = await fsp.stat(path.join(dir, d.name))
        size = s.size
        mtimeMs = s.mtimeMs
      } catch {
        // A single entry failing stat (race deletion / permissions) does not affect the whole directory listing
      }
      return { name: d.name, isDirectory: d.isDirectory(), isFile: d.isFile(), size, mtimeMs }
    }),
  )
  return { ok: true, op: 'list', path: dir, entries }
}

async function statOp(target: string): Promise<ProjectFsResult> {
  try {
    const s = await fsp.stat(target)
    const stat: BaseFileStat = {
      exists: true,
      isDirectory: s.isDirectory(),
      isFile: s.isFile(),
      size: s.size,
      mtimeMs: s.mtimeMs,
      ctimeMs: s.ctimeMs,
    }
    return { ok: true, op: 'stat', path: target, exists: true, stat }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { ok: true, op: 'stat', path: target, exists: false, stat: null }
    }
    return { ok: false, error: errText(err) }
  }
}

async function readOp(file: string, o: Record<string, unknown>): Promise<ProjectFsResult> {
  const stat = await fsp.stat(file)
  if (!stat.isFile()) return { ok: false, error: 'The target path is not a file: ' + file }
  const encoding = o.encoding === 'base64' ? 'base64' : 'utf8'
  const offset = typeof o.offset === 'number' && Number.isFinite(o.offset) ? Math.max(0, Math.floor(o.offset)) : 0
  const maxBytes = typeof o.maxBytes === 'number' && Number.isFinite(o.maxBytes) ? Math.max(0, Math.floor(o.maxBytes)) : undefined
  if (encoding === 'base64') {
    const buf = await fsp.readFile(file)
    const end = maxBytes !== undefined ? Math.min(buf.length, offset + maxBytes) : buf.length
    const sliced = buf.subarray(Math.min(offset, buf.length), end)
    return { ok: true, op: 'read', content: sliced.toString('base64'), encoding, size: stat.size }
  }
  const full = await fsp.readFile(file, 'utf-8')
  const end = maxBytes !== undefined ? offset + maxBytes : full.length
  return {
    ok: true,
    op: 'read',
    content: full.slice(Math.min(offset, full.length), end),
    encoding,
    size: stat.size,
    totalChars: full.length,
  }
}

async function writeOp(file: string, o: Record<string, unknown>, roots: string[]): Promise<ProjectFsResult> {
  // A root cannot be overwritten as a file: roots carry directory semantics in the declaration; writing through one would leave the whole authorized tree without an anchor
  if (roots.some((r) => path.resolve(r) === file)) {
    return { ok: false, error: 'The target path is a declared project root itself; it cannot be written as a file: write to a file under it' }
  }
  const content = o.content
  if (content === undefined || content === null) return { ok: false, error: 'write is missing content' }
  await fsp.mkdir(path.dirname(file), { recursive: true })
  const encoding = o.encoding === 'base64' ? 'base64' : 'utf8'
  if (encoding === 'base64') {
    const buf = Buffer.from(String(content), 'base64')
    if (o.overwrite === false && fs.existsSync(file)) return { ok: false, error: 'The target file already exists and overwrite=false: ' + file }
    await fsp.writeFile(file, buf)
    return { ok: true, op: 'write', path: file, bytesWritten: buf.length }
  }
  if (o.overwrite === false && fs.existsSync(file)) return { ok: false, error: 'The target file already exists and overwrite=false: ' + file }
  await fsp.writeFile(file, String(content), 'utf-8')
  return { ok: true, op: 'write', path: file, bytesWritten: Buffer.byteLength(String(content), 'utf-8') }
}

async function editOp(file: string, o: Record<string, unknown>): Promise<ProjectFsResult> {
  const edit = (o.edit ?? {}) as Record<string, unknown>
  if (!fs.existsSync(file)) return { ok: false, error: 'File does not exist: ' + file }
  const original = await fsp.readFile(file, 'utf-8')
  let next = original
  if (typeof edit.content === 'string') {
    next = edit.content
  } else if (edit.replace && typeof edit.replace === 'object') {
    const r = edit.replace as Record<string, unknown>
    const target = typeof r.target === 'string' ? r.target : ''
    const replacement = typeof r.replacement === 'string' ? r.replacement : ''
    if (!target) return { ok: false, error: 'edit.replace is missing target' }
    if (!original.includes(target)) return { ok: false, error: 'The replacement fragment was not found in the file: "' + target.slice(0, 60) + '"' }
    next = r.all === true ? original.split(target).join(replacement) : original.replace(target, replacement)
  } else if (typeof edit.append === 'string') {
    next = original + edit.append
  } else {
    return { ok: false, error: 'edit needs one of content / replace / append' }
  }
  await fsp.writeFile(file, next, 'utf-8')
  return { ok: true, op: 'edit', path: file, modified: next !== original }
}

/** The other end of move/copy: must likewise fall inside an authorized root (moving within or into a root is fine; moving out is not) */
async function resolveDest(o: Record<string, unknown>, roots: string[]): Promise<string | { error: string }> {
  const to = String(o.to ?? '')
  if (!to) return { error: 'Missing target path to' }
  const dest = path.resolve(to)
  if (!withinRoots(dest, roots)) {
    return { error: 'The target path is outside the declared project root: ' + dest }
  }
  return dest
}

async function moveOp(from: string, o: Record<string, unknown>, roots: string[]): Promise<ProjectFsResult> {
  const dest = await resolveDest(o, roots)
  if (typeof dest === 'object') return { ok: false, error: dest.error }
  if (!fs.existsSync(from)) return { ok: false, error: 'The source path does not exist: ' + from }
  await fsp.mkdir(path.dirname(dest), { recursive: true })
  await fsp.rename(from, dest)
  return { ok: true, op: 'move', path: dest }
}

async function copyOp(from: string, o: Record<string, unknown>, roots: string[]): Promise<ProjectFsResult> {
  const dest = await resolveDest(o, roots)
  if (typeof dest === 'object') return { ok: false, error: dest.error }
  if (!fs.existsSync(from)) return { ok: false, error: 'The source path does not exist: ' + from }
  await fsp.mkdir(path.dirname(dest), { recursive: true })
  await fsp.cp(from, dest, { recursive: true, force: o.overwrite !== false })
  return { ok: true, op: 'copy', path: dest }
}

async function deleteOp(target: string): Promise<ProjectFsResult> {
  if (!fs.existsSync(target)) return { ok: false, error: 'The target does not exist, cannot delete: ' + target }
  await fsp.rm(target, { recursive: true, force: true })
  return { ok: true, op: 'delete', path: target }
}

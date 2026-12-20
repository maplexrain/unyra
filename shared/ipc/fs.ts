/**
 * This file owns the IPC contract for the **base filesystem and project:fs** channel group:
 * base.files.* directory entries / stat / read / write / edit / list results, plus file operations
 * on project node paths (project:fs, see learn/projects and electron/base/projectFiles).
 *
 * It was split out of shared/ipc.ts by channel group. Shapes are unchanged and everything is
 * re-exported verbatim through the shared/ipc.ts facade, so callers keep their import paths.
 */

/* ---------- Base filesystem and process management (base.files.* / base.process.*) ---------- */

export interface BaseFileEntry {
  name: string
  isDirectory: boolean
  isFile: boolean
  size: number
  mtimeMs: number
}

export interface BaseFileStat {
  exists: boolean
  isDirectory: boolean
  isFile: boolean
  size: number
  mtimeMs: number
  ctimeMs: number
}

export type BaseFileReadResult =
  | { ok: true; content: string; encoding: string; size: number; sizeBytes?: number; chars?: number; totalChars?: number }
  | { ok: false; error: string }

export type BaseFileWriteResult =
  | { ok: true; path: string; bytesWritten?: number }
  | { ok: false; error: string }

export interface BaseFileEditOpts {
  replace?: {
    target?: string
    replacement?: string
    old?: string
    new?: string
    find?: string
    search?: string
    replace?: string
    all?: boolean
  }
  edits?: Array<{
    target?: string
    replacement?: string
    old?: string
    new?: string
    find?: string
    search?: string
    replace?: string
    append?: string
    prepend?: string
    insert?: string
    after?: string
    before?: string
    all?: boolean
    [k: string]: unknown
  }>
  content?: string
  append?: string
  prepend?: string
  start?: number
  end?: number
}

export type BaseFileEditResult =
  | { ok: true; path: string; modified: boolean }
  | { ok: false; error: string }

export type BaseFileListResult =
  | { ok: true; path: string; entries: BaseFileEntry[]; exists?: boolean }
  | { ok: false; error: string }

export type BaseFileStatResult =
  | { ok: true; exists?: boolean; stat: BaseFileStat }
  | { ok: false; error: string }

export type BaseFileOpResult =
  | { ok: true }
  | { ok: false; error: string }

/* ---------- File operations on project node paths (project:fs, see learn/projects and electron/base/projectFiles) ----------
 *
 * Used by: electron/base/projectFiles.ts (the project:fs handler) and src/lib/projectFs in the renderer
 * (canvas directory expansion and the agent's api.project.*).
 *
 * Authorization model: **declaring is authorizing**. Every renderer call carries a roots snapshot
 * (the project roots that are declared and resolved at that moment); the main process resolves the
 * requested path and runs it only if it falls inside one of those roots. The two checks (renderer
 * narrowing + main-process whitelist) share no state: roots are read fresh each time, so deleted
 * nodes or moved paths take effect immediately.
 */

export type ProjectFsOp =
  | { op: 'list'; path: string }
  | { op: 'stat'; path: string }
  | { op: 'read'; path: string; encoding?: 'utf8' | 'base64'; maxBytes?: number; offset?: number }
  | { op: 'write'; path: string; content: string; encoding?: 'utf8' | 'base64'; overwrite?: boolean }
  | { op: 'edit'; path: string; edit: { content?: string; replace?: { target: string; replacement: string; all?: boolean }; append?: string } }
  | { op: 'mkdir'; path: string }
  | { op: 'move'; path: string; to: string }
  | { op: 'copy'; path: string; to: string; overwrite?: boolean }
  | { op: 'delete'; path: string }

export type ProjectFsRequest = ProjectFsOp & {
  /** Authorization roots for this call (absolute paths; the renderer reads them from the store each time) */
  roots: string[]
}

export type ProjectFsResult =
  | { ok: true; op: 'list'; path: string; entries: BaseFileEntry[] }
  | { ok: true; op: 'stat'; path: string; exists: boolean; stat: BaseFileStat | null }
  | { ok: true; op: 'read'; content: string; encoding: string; size: number; totalChars?: number }
  | { ok: true; op: 'write'; path: string; bytesWritten: number }
  | { ok: true; op: 'edit'; path: string; modified: boolean }
  | { ok: true; op: 'mkdir' | 'move' | 'copy' | 'delete'; path: string }
  | { ok: false; error: string }


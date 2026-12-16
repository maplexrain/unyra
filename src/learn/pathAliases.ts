/**
 * Node path alias convention (single source).
 *
 * Since 2026-12, relative paths declared on a node always use `@alias/…`, never a
 * direct `files/…`, `workspace/…`, or computer absolute path (web node URLs are
 * excluded). This keeps the same topology valid when the data root changes, the machine
 * is swapped, or it is handed to another agent, unaffected by drive-letter changes.
 *
 * Built-in aliases:
 * - `@files/…`     Current goal's file area (common copy directory for all file nodes)
 * - `@workspace/…` This node's own workspace (`goals/{goal}/workspaces/{nodeId}/`)
 * - `@goal/…`      Current goal root directory (used when a project node points to
 *   another directory in the goal)
 * - `@workspaces/…` Parent directory of all current-goal node workspaces (fallback,
 *   rarely used)
 *
 * Legacy `files/…` / `workspace/…` still resolve; when read back for display this module
 * normalizes them to `@files/…` / `@workspace/…`, and new writes only take alias form.
 */

import { goalDir, goalFilesDir, nodeWorkspaceDir, WORKSPACES_DIR } from './v4/paths'

export const PATH_ALIASES = ['files', 'workspace', 'goal', 'workspaces'] as const
export type PathAlias = (typeof PATH_ALIASES)[number]

export interface AliasScope {
  goalId: string | null | undefined
  /** Current node / the node declaring this path: `@workspace` anchors its root with it */
  nodeId?: string | null
}

export type PathRef =
  | { kind: 'absolute'; path: string }
  | { kind: 'userRel'; path: string }

const ABS_PATH = /^[a-zA-Z]:[\\/]|^\\\\|^\//

/** Windows drive letter, UNC, and POSIX root: these are not relative declarations */
export function isAbsolutePath(raw: string): boolean {
  return ABS_PATH.test(raw.trim().replace(/\\/g, '/'))
}

function normalizeSlashes(raw: string): string {
  return raw.trim().replace(/\\/g, '/').replace(/^\.\/+/, '')
}

/** Resolve `@alias/…`; returns null when not an alias. Aliases are case-insensitive; output is uniformly lowercased. */
export function parseAlias(raw: string): { alias: PathAlias; rest: string } | null {
  const p = normalizeSlashes(raw)
  if (!p.startsWith('@')) return null
  const m = p.match(/^@([a-zA-Z][\w-]*)(?:\/(.*))?$/)
  if (!m) return null
  const alias = m[1].toLowerCase()
  if (!(PATH_ALIASES as readonly string[]).includes(alias)) return null
  const rest = (m[2] ?? '').replace(/^\/+/, '').replace(/\/+$/, '')
  return { alias: alias as PathAlias, rest }
}

/** Normalize `@alias/…` to lowercase; unknown aliases are kept verbatim (handed up to error). */
export function canonicalAliasPath(raw: string): string {
  const parsed = parseAlias(raw)
  if (!parsed) return normalizeSlashes(raw)
  return `@${parsed.alias}${parsed.rest ? '/' + parsed.rest : ''}`
}

/**
 * Display / write form of a file node's `data.url`:
 * - absolute path kept (legacy file-node compat);
 * - `files/x`, bare filename -> `@files/x`;
 * - `workspace/x` -> `@workspace/x`;
 * - already an alias: only lowercase normalization.
 */
export function canonicalFileUrl(raw: string): string {
  const p = normalizeSlashes(raw)
  if (!p) return ''
  if (isAbsolutePath(p)) return p
  if (parseAlias(p)) return canonicalAliasPath(p)
  if (/^files\//i.test(p)) return '@files/' + p.replace(/^files\//i, '')
  if (/^workspace\//i.test(p)) return '@workspace/' + p.replace(/^workspace\//i, '')
  // Legacy convention allowed a bare filename (landing dir is the goal files)
  if (!p.includes('/')) return '@files/' + p
  return p
}

/**
 * Display / write form of a project node's `data.path`:
 * - absolute path kept;
 * - legacy `files/` / `workspace/` normalized to aliases;
 * - already an alias: normalized;
 * - other bare relative paths kept verbatim (legacy projects still point at the old
 *   docs layout; the root must not be changed rashly).
 */
export function canonicalProjectPath(raw: string): string {
  const p = normalizeSlashes(raw)
  if (!p) return ''
  if (isAbsolutePath(p)) return p
  if (parseAlias(p)) return canonicalAliasPath(p)
  if (/^files\//i.test(p)) return '@files/' + p.replace(/^files\//i, '')
  if (/^workspace\//i.test(p)) return '@workspace/' + p.replace(/^workspace\//i, '')
  return p
}

/** Alias -> path relative to the current user; returns null when not an alias or context is missing. */
export function resolveAliasUserRel(raw: string, scope: AliasScope): string | null {
  const parsed = parseAlias(raw)
  if (!parsed) return null
  const goalId = scope.goalId
  if (!goalId) return null
  const { alias, rest } = parsed
  if (alias === 'files') return rest ? `${goalFilesDir(goalId)}/${rest}` : goalFilesDir(goalId)
  if (alias === 'goal') return rest ? `${goalDir(goalId)}/${rest}` : goalDir(goalId)
  if (alias === 'workspaces') {
    const base = `${goalDir(goalId)}/${WORKSPACES_DIR}`
    return rest ? `${base}/${rest}` : base
  }
  // workspace: must anchor to some node; no guessing without a nodeId
  return scope.nodeId ? `${nodeWorkspaceDir(goalId, scope.nodeId)}${rest ? '/' + rest : ''}` : null
}

/**
 * A file URL -> disk location. The alias resolves to userRel; other relative forms
 * follow the old convention: absolute path given directly; legacy `files/x` converted
 * to alias by `canonicalFileUrl`; other relative paths are treated as relative to the
 * current user (same convention as legacy `files.read`).
 */
export function resolveFileUrlRef(raw: string, scope: AliasScope): PathRef | null {
  const url = canonicalFileUrl(raw)
  if (!url) return null
  if (isAbsolutePath(url)) return { kind: 'absolute', path: url }
  const aliasRel = resolveAliasUserRel(url, scope)
  if (aliasRel) return { kind: 'userRel', path: aliasRel }
  if (url.startsWith('@')) return null
  return { kind: 'userRel', path: url }
}

/**
 * Project path -> disk location. Absolute path given directly; `@` alias resolves to a
 * userRel inside the goal; bare relative paths return null and fall back to
 * projectView's old docs layout (root not changed here).
 */
export function resolveProjectPathRef(raw: string, scope: AliasScope): PathRef | null {
  const p = canonicalProjectPath(raw)
  if (!p) return null
  if (isAbsolutePath(p)) return { kind: 'absolute', path: p }
  const aliasRel = resolveAliasUserRel(p, scope)
  if (aliasRel) return { kind: 'userRel', path: aliasRel }
  return null
}

/** Name shown on a file-node card / file list (strip the alias prefix, keep only the last segment) */
export function fileNameFromPath(raw: string): string {
  const p = canonicalFileUrl(raw)
  const base = p.replace(/^@[a-z-]+\//i, '').replace(/^files\//i, '').replace(/^workspace\//i, '')
  return base.split('/').filter(Boolean).pop() ?? p
}

/**
 * Application path roster (the source of truth for `api.pathlist()`).
 *
 * One static roster + a set of **lazy** value functions: what is registered is "name + a
 * function returning a path"; the function is evaluated **at the moment pathlist is called**, so
 * after switching goal / session / agent what is returned is always fresh. Each resolver takes
 * material only from `PathListContext` — the context is filled by the host each round (user root,
 * current goal id, current agent id); the roster imports no store, staying pure computation.
 *
 * The return value is **one whole text block** (not a structured array): the common prefix once on
 * the first line, then one entry per line, indentation = parent-child directory, a child line
 * writes only the remainder after the parent line — far fewer tokens than a JSON array, usable
 * straight away by the model.
 */

import { agentDirOf, agentMcpConfigPathOf } from '../agentPaths'
import { goalDir, goalFilesDir, nodeWorkspaceDir } from '../../learn/v4/paths'

/** All material for roster values: computed and filled by the host for the current round (null when absent) */
export interface PathListContext {
  /** Absolute path of the user data directory (`users/{uid}`); cartesian assembly all lives under it */
  userRoot: string | null
  /** unyra data root (`storageRoot()`), for cross-user inspection */
  storageRoot: string | null
  /** Current goal id */
  goalId: string | null
  /** Current agent entity id (built-in role = role id; external / free chat = entity id) */
  agentId: string | null
  /** Node served by the current round (`@workspace` anchors to its own workspace) */
  nodeId?: string | null
}

export type PathResolver = (ctx: PathListContext) => string | null

export interface PathEntry {
  name: string
  /** Lazy value: computed on call, not frozen after registration */
  at: PathResolver
  /** One line explaining what this place is for: a bare path name leaves the model unsure where it can write / what to read */
  desc: string
}

/** One path entry to render: name + description + segment sequence relative to the common prefix */
interface PathRow {
  name: string
  desc: string
  segs: string[]
}

const entries: PathEntry[] = []

/** Join an absolute path: '/' separator, extra slashes eaten; returns verbatim if any segment is empty. */
function joinAbs(...parts: Array<string | null | undefined>): string | null {
  const segs = parts.map((p) => (p ?? '').trim()).filter(Boolean)
  if (!segs.length) return null
  return segs
    .map((s, i) =>
      i === 0 ? s.replace(/\\/g, '/').replace(/\/+$/g, '') : s.replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''),
    )
    .join('/')
}

/**
 * Register (or replace by name) one path entry. The roster is **idempotent**: repeated
 * registration under the same name only updates the value function and description, the order
 * keeps the first registration's position — host modules reloading do not grow the list longer.
 * `desc` is required: with only the path name, the model does not know what to read there / where
 * it can write.
 */
export function registerPath(name: string, at: PathResolver, desc: string): void {
  const trimmed = name.trim()
  if (!trimmed) return
  const hit = entries.find((e) => e.name === trimmed)
  if (hit) {
    hit.at = at
    hit.desc = desc.trim()
    return
  }
  entries.push({ name: trimmed, at, desc: desc.trim() })
}

/** Roster snapshot (read-only, for debugging and tests) */
export function registeredPaths(): Array<{ name: string; at: PathResolver; desc: string }> {
  return entries.map((e) => ({ name: e.name, at: e.at, desc: e.desc }))
}

/** Lexicographic order of segment sequences: a strict ancestor always precedes its descendants, and one subtree is contiguous — stack indentation then makes sense */
function compareSegs(a: string[], b: string[]): number {
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i += 1) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
  }
  return a.length - b.length
}

/** Two spaces per indent level: enough to read hierarchy, without the spaces themselves eating tokens */
const INDENT = '  '

/** Whether `parent` is the strict ancestor segment sequence of `child` (a child line can only be said to "hang under the parent line") */
function isStrictPrefix(parent: string[], child: string[]): boolean {
  if (parent.length === 0 || parent.length >= child.length) return false
  for (let i = 0; i < parent.length; i += 1) if (parent[i] !== child[i]) return false
  return true
}

/**
 * Compute the roster into **one whole text block**: one entry per line, indentation =
 * parent-child directory.
 *
 * Two-level token saving: the common prefix is written once on the first line (`prefix: ...`);
 * child lines write only the "remainder after the parent line", not repeating segments the parent
 * already stated. So the `goal` line writes only the goal id, `workspace` only `workspaces`. No
 * structured array; the model can use it straight as a path.
 */
export function pathListOf(ctx: PathListContext): string {
  const abs: Array<{ name: string; at: string; desc: string }> = []
  for (const e of entries) {
    let raw: string | null = null
    try {
      raw = e.at(ctx)
    } catch {
      raw = null
    }
    const v = (raw ?? '').trim()
    if (v) abs.push({ name: e.name, at: v, desc: e.desc })
  }
  if (!abs.length) return 'error: no app paths available yet (host did not pass context)'

  const split = abs.map((x) => ({
    name: x.name,
    desc: x.desc,
    segs: x.at.replace(/\\/g, '/').split('/').filter(Boolean),
  }))
  // Common prefix: converge entry by entry to the shared segment sequence (the drive letter `C:` is also a segment; fully identical eats the whole entry)
  const first = split[0].segs
  let common = first.length
  for (const item of split.slice(1)) {
    let n = 0
    while (n < common && n < item.segs.length && item.segs[n] === first[n]) n += 1
    common = n
  }
  const prefix = first.slice(0, common).join('/')

  // Order decides "who hangs under whom": by segment lexicographic order (ancestor before descendant, subtree contiguous), so stack indentation lines up
  const rows: PathRow[] = split
    .map((x) => ({ name: x.name, desc: x.desc, segs: x.segs.slice(common) }))
    .sort((a, b) => compareSegs(a.segs, b.segs))

  const lines: string[] = [`prefix: ${prefix}`]
  // The stack pushes only **true ancestor** lines: the entry with an empty remainder (the prefix itself) is not pushed, lest everything indent one level for nothing
  const stack: PathRow[] = []
  for (const row of rows) {
    while (stack.length && !isStrictPrefix(stack[stack.length - 1].segs, row.segs)) stack.pop()
    const parent = stack.length ? stack[stack.length - 1] : null
    const tail = parent ? row.segs.slice(parent.segs.length) : row.segs
    const indent = INDENT.repeat(stack.length)
    // Description follows the path: saves a round-trip of guessing "what can this directory do", without taking an extra line
    lines.push(`${indent}${row.name}: ${tail.length ? tail.join('/') : '.'}${row.desc ? `  # ${row.desc}` : ''}`)
    if (row.segs.length) stack.push(row)
  }
  return lines.join('\n')
}

/* ---------- built-in roster: app-inherent paths, all lazy ---------- */

// User directory: the root of every relative path
registerPath('user', (c) => c.userRoot, 'Current user data directory; goals / agents live under it')
// Data root (cross-user inspection; usually two levels up from the user directory)
registerPath('root', (c) => c.storageRoot, 'unyra data root (parent of users), for cross-user inspection')
// Goal directory: parent directory of all goals (including their nodes and workspaces)
registerPath('goals', (c) => (c.userRoot ? joinAbs(c.userRoot, 'goals') : null), 'Parent of all goals; one directory per goal')
// Current goal directory
registerPath(
  'goal',
  (c) => (c.goalId ? joinAbs(c.userRoot, goalDir(c.goalId)) : null),
  'Current goal directory: nodes, documents, workspaces live under it',
)
// Current goal's file area (node local file copies all land here)
registerPath(
  'files',
  (c) => (c.goalId ? joinAbs(c.userRoot, goalFilesDir(c.goalId)) : null),
  'Current goal file area: copies referenced by file nodes as @files/{name} actually live here',
)
// Current node's workspace (the node this agent serves this round; falls back to the workspace parent directory when there is no node)
registerPath(
  'workspace',
  (c) =>
    c.goalId
      ? c.nodeId
        ? joinAbs(c.userRoot, nodeWorkspaceDir(c.goalId, c.nodeId))
        : joinAbs(c.userRoot, goalDir(c.goalId), 'workspaces')
      : null,
  'Current node workspace: relative root for @workspace/{path}; without a current node, parent of all node workspaces',
)
// Parent directory of all node workspaces (used when inspecting across nodes)
registerPath(
  'workspaces',
  (c) => (c.goalId ? joinAbs(c.userRoot, goalDir(c.goalId), 'workspaces') : null),
  'Parent of all node workspaces under the current goal; one workspaces/{nodeId}/ subdir per node',
)
// Current agent directory (agent.json / prompts / assets / skills / mcp.json all live under it)
registerPath(
  'agent',
  (c) => (c.agentId ? joinAbs(c.userRoot, agentDirOf(c.agentId)) : null),
  'Current agent directory: agent.json, prompts, assets, skills, mcp.json live under it',
)
/*
 * Skills under the current agent's **own directory** (user's 2026-12-03 correction): not any
 * global skill directory. Each external skill is one subdirectory with its own SKILL.md; when
 * work needs to read the body, follow this path downward.
 */
registerPath(
  'skills',
  (c) => (c.agentId ? joinAbs(c.userRoot, agentDirOf(c.agentId), 'skills') : null),
  'skills under the current agent directory: one subdir per skill (with SKILL.md and references / scripts)',
)
/*
 * MCP server list file: `agents/{id}/mcp.json`.
 * Lets the model / user find it along one path; after the file changes, next round's work
 * connects servers per the new list.
 */
registerPath(
  'mcp',
  (c) => (c.agentId ? joinAbs(c.userRoot, agentMcpConfigPathOf(c.agentId)) : null),
  'MCP server list for the current agent (json file): one entry per server in servers[]; takes effect next work round after editing',
)

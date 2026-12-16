/**
 * What this file owns: the workspace directory — the **real** `workspace/` subdirectory in each
 * node directory (`users/{uid}/docs/{goal}/{node}/workspace/…`; for the goal root node,
 * `docs/{goal}/workspace/`) and its correspondence to the knowledge tree (pure path math; disk
 * IO lives in the UI layer and ops).
 *
 * Why it exists: notes / papers / super docs in the file explorer are ledgers the app manages
 * itself (serialized from the store), while the 'workspace' is **real files** both the user and
 * tutor can touch directly — visible in the system file explorer, and anything can be placed in
 * it. The directory follows the node (the same-name segment of nodeLayout; the last segment is
 * fixed `workspace/`), so 'where this node's workspace is' needs no stored field; it is always
 * derived fresh from the layout.
 *
 * The workspace lives **inside** the docs tree, protected by the ASSET_DIRS rules (see
 * learn/layout): it skips document parsing at startup (isAssetBinary skips), moves along when
 * the node directory is renamed (assetMoves), and child nodes cannot reuse the 'workspace' name
 * (nodeLayout's used set). Deleting a node deletes its workspace too — the right-click menu's
 * 'including all its files' refers to it. Files in legacy (unreleased) versions under
 * users/{uid}/workspace/ are outside the protection scope and left untouched.
 */

import type { LearnStore } from './types'
import { nodeWorkspaceDir } from './v4/paths'
import { getNode, getAllNodes } from './v4/selectors'

/** A node's workspace directory (relative to the current user, e.g. goals/{goalId}/workspaces/{nodeId}); null when the node is not in any goal */
export function wsRelOf(store: LearnStore, nodeId: string): string | null {
  const node = getNode(store, nodeId)
  if (!node || !store.goals.some((g) => g.id === node.goalId)) return null
  return nodeWorkspaceDir(node.goalId, nodeId)
}

/**
 * **Relative-to-current-user** path for an internal workspace file (the tab's ws identity
 * {nodeId, seg}): derived fresh as `workspace dir + seg` — after the node directory is renamed
 * this path follows it, and the tab still points accurately. Returns null when it cannot be
 * derived (node deleted).
 */
export function wsRelOfTab(store: LearnStore, ref: { nodeId: string; seg: string }): string | null {
  const base = wsRelOf(store, ref.nodeId)
  return base ? base + '/' + ref.seg : null
}

/**
 * Reverse lookup (the other direction of wsRelOfTab): which node's workspace a workspace file
 * (relative-to-current-user path) falls into, converted to the tab identity {nodeId, seg} —
 * opening a workspace file and resolving a ws chip both go through it. Returns null when it
 * falls into no node workspace.
 *
 * Same source as wsRevealOfAbs (one layout derived fresh, whole table compared against); this
 * side takes the 'relative to current user' path, so no user prefix needs stripping.
 */
export function wsRefOfRel(
  store: LearnStore,
  rel: string,
): { kind: 'ws'; nodeId: string; seg: string } | null {
  const norm = rel.replace(/\\/g, '/').replace(/^\.\//, '')
  if (!norm) return null
  for (const n of getAllNodes(store)) {
    if (!store.goals.some((g) => g.id === n.goalId)) continue
    const base = nodeWorkspaceDir(n.goalId, n.id)
    if (norm.startsWith(base + '/')) return { kind: 'ws', nodeId: n.id, seg: norm.slice(base.length + 1) }
  }
  return null
}

/**
 * Reverse lookup: which node's workspace a file on disk falls into (for explorer tab location).
 * userPrefix is the shared prefix of the user directory ({root}/users/{uid}, see userAbsPath in
 * lib/storage) — strip it, and the remainder matches the docs layout's same 'relative to current
 * user' rule; null when it falls into no node workspace. One layout derived fresh, whole table
 * compared, node by node nodeLayout is not recomputed (that would be quadratic).
 */
export function wsRevealOfAbs(
  store: LearnStore,
  abs: string,
  userPrefix: string | null,
): { nodeId: string; rel: string } | null {
  if (!userPrefix) return null
  /*
   * Normalize both sides to slashes before comparing: on Windows the data root is a backslash path
   * (C:\…\unyra), and the absolute path userAbsPath builds is a mix of 'backslash root +
   * slash second half' — without normalization startsWith never matches, and workspace file
   * location goes completely dark.
   */
  const prefix = userPrefix.replace(/\\/g, '/')
  const norm = abs.replace(/\\/g, '/')
  if (!norm.startsWith(prefix + '/')) return null
  const rest = norm.slice(prefix.length + 1)
  for (const n of getAllNodes(store)) {
    if (!store.goals.some((g) => g.id === n.goalId)) continue
    const base = nodeWorkspaceDir(n.goalId, n.id)
    if (rest.startsWith(base + '/')) return { nodeId: n.id, rel: rest }
  }
  return null
}

/**
 * Compose a subpath (file or subdirectory) under the node's workspace directory.
 * Empty, '.', '..', and segments carrying slash / backslash are blocked piece by piece — the
 * main process's resolveInside blocks a second line here; blocking first lets the error be
 * phrased human-readably instead of letting a 'path invalid' message float back.
 */
export function wsJoin(base: string, segments: readonly string[]): string | null {
  for (const raw of segments) {
    const seg = raw.trim()
    if (!seg || seg === '.' || seg === '..' || seg.includes('/') || seg.includes('\\')) return null
  }
  return [base, ...segments.map((s) => s.trim())].join('/')
}

/** Whether a file / directory name can land on disk (not empty, dot, or double dot; no slash or backslash) */
export function wsNameOk(name: string): boolean {
  const s = name.trim()
  return !!s && s !== '.' && s !== '..' && !s.includes('/') && !s.includes('\\')
}

/**
 * Avoid name collisions in taken (names already present in the same directory): add a number to
 * a name with no extension; insert it before the extension when there is one (new file 2.md).
 * Same convention as Windows Explorer, so repeated new-file clicks do not overwrite each other.
 */
export function wsAllocateName(want: string, taken: ReadonlySet<string>): string {
  if (!taken.has(want)) return want
  const dot = want.lastIndexOf('.')
  const stem = dot > 0 ? want.slice(0, dot) : want
  const ext = dot > 0 ? want.slice(dot) : ''
  for (let i = 2; i < 100; i++) {
    const next = stem + ' ' + i + ext
    if (!taken.has(next)) return next
  }
  return want + ' ' + Date.now()
}

/**
 * Drag-and-drop MIME for workspace **internal** move / copy (payload is JSON: {rel, dir}).
 *
 * Deliberately separate from CHIP_MIME: the same file dragged out carries two copies of data —
 * dropped on the document area / input box it is 'open / reference' (consumes CHIP_MIME),
 * dropped on a workspace directory row it is 'move / Ctrl=copy' (consumes this copy). Each kind
 * of drop point recognizes only its own MIME, no false triggers.
 */
export const WS_MOVE_MIME = 'application/x-moji-ws-move'

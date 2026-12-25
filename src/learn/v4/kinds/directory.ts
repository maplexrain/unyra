/**
 * directory (directory node) — an authorization statement for one real disk path.
 *
 * The directory node itself is only a path declaration; topologically it can connect upstream
 * and downstream like any other node (at most one upstream per node). `pathKind` is inferred
 * from the path (same rule as V3's `projects.inferPathKind`; a copy lives here because that V3
 * module indirectly imports the renderer storage facade, and V4 must not depend the other way).
 */

import type { NodeKindSpec, ProjectData } from '../types'
import { t } from '../../../i18n'
import { CARD_H, PROJ_CARD_W } from '../canvasMetrics'
import { clip } from '../canvasText'
import { isRecord } from './shared'
import { canonicalProjectPath, parseAlias, PATH_ALIASES } from '../../pathAliases'

/** Absolute path check: Windows drive letter / UNC / POSIX root */
export function inferPathKind(raw: string): ProjectData['pathKind'] {
  const p = raw.trim()
  if (/^[a-zA-Z]:[\\/]/.test(p)) return 'absolute'
  if (/^\\\\/.test(p)) return 'absolute'
  if (p.startsWith('/')) return 'absolute'
  return 'relative'
}

function toData(raw: unknown, prev: ProjectData | null): ProjectData {
  const src = isRecord(raw) ? raw : {}
  const rawPath = typeof src.path === 'string' ? src.path : (prev?.path ?? '')
  const path = canonicalProjectPath(rawPath)
  const manualPath = src.manualPath === true || (src.manualPath === undefined && prev?.manualPath === true)
  const pathBound =
    src.pathBound === true
      ? true
      : src.pathBound === false
        ? false
        : manualPath
          ? prev?.pathBound === true
          : !!path
  // pathKind is always inferred from the path; no parameter override is accepted (the same path cannot be both relative and absolute)
  return {
    path,
    pathKind: inferPathKind(path),
    ...(pathBound ? { pathBound: true } : {}),
    ...(manualPath ? { manualPath: true } : {}),
  }
}

export const directoryKind: NodeKindSpec<'directory'> = {
  kind: 'directory',
  label: 'Directory',

  createData(input) {
    const src = isRecord(input) ? input : {}
    const data = toData(input, null)
    // No submitted path = blank directory card; non-empty is required only when explicitly submitted
    if (src.path === undefined) return { ok: true, data }
    if (typeof src.path !== 'string' || !data.path) {
      return { ok: false, error: 'Directory node requires path (@files/…, @goal/…, or an absolute computer path)' }
    }
    if (data.path.startsWith('@') && !parseAlias(data.path)) {
      return { ok: false, error: `Unknown path alias; available: ${PATH_ALIASES.map((a) => '@' + a).join(' / ')}` }
    }
    return { ok: true, data }
  },

  validateUpdate(prev, patch) {
    if (patch.data === undefined) return { ok: true }
    if (!isRecord(patch.data)) return { ok: false, error: 'directory data must be an object' }
    const next = toData(patch.data, prev.data)
    if (patch.data.path !== undefined && !next.path) return { ok: false, error: 'Directory node path cannot be empty' }
    if (next.path.startsWith('@') && !parseAlias(next.path)) {
      return { ok: false, error: `Unknown path alias; available: ${PATH_ALIASES.map((a) => '@' + a).join(' / ')}` }
    }
    const diagnostics: string[] = []
    if (prev.data.pathKind === 'absolute' && next.pathKind === 'relative') {
      diagnostics.push('Path changed from absolute to relative: the authorized scope becomes the goal-relative alias path')
    }
    return { ok: true, data: next, ...(diagnostics.length ? { diagnostics } : {}) }
  },

  agentDoc: {
    summary: 'Directory node — authorization declaration for a real disk path; gives a directory to the agent for read/write, and can connect upstream or downstream.',
    createFields: 'title, data.path (relative paths use @files/… / @goal/…; use absolute paths only for external directories)',
    updateFields: 'title, data.path (pathKind inferred automatically from the path)',
  },

  toAgentView(node) {
    return {
      uuid: node.id,
      kind: node.kind,
      title: node.title,
      path: node.data.path,
      pathKind: node.data.pathKind,
    }
  },

  canvas: {
    width: PROJ_CARD_W,
    measureHeight() {
      return CARD_H
    },
    present(node, ctx) {
      const path = node.data.path
      const resolved = ctx.projectResolved?.(node.id) ?? null
      return {
        title: node.title,
        subtitle: path
          ? t(
              node.data.pathKind === 'relative' ? 'Relative · {0}' : 'Absolute · {0}',
              clip(path, 42),
            )
          : t('Declare a real path and hand a directory to the agent'),
        ...(path ? {} : { blank: true }),
        project: { path, pathKind: node.data.pathKind, resolved, ...(node.data.pathBound === true ? { pathBound: true } : {}) },
      }
    },
  },
}


/**
 * directory (directory node) — an authorization statement for one real disk path.
 *
 * The directory node itself is only a path declaration; topologically it can connect upstream
 * and downstream like any other node (at most one upstream per node). `pathKind` is inferred
 * from the path (same rule as V3's `projects.inferPathKind`; a copy lives here because that V3
 * module indirectly imports the renderer storage facade, and V4 must not depend the other way).
 */

import type { NodeKindSpec, ProjectData } from '../types'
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
  label: '目录',

  createData(input) {
    const src = isRecord(input) ? input : {}
    const data = toData(input, null)
    // No submitted path = blank directory card; non-empty is required only when explicitly submitted
    if (src.path === undefined) return { ok: true, data }
    if (typeof src.path !== 'string' || !data.path) {
      return { ok: false, error: '目录节点需要 path（@files/…、@workspace/…、@goal/… 或电脑绝对路径）' }
    }
    if (data.path.startsWith('@') && !parseAlias(data.path)) {
      return { ok: false, error: `未知的路径别名；可用 ${PATH_ALIASES.map((a) => '@' + a).join(' / ')}` }
    }
    return { ok: true, data }
  },

  validateUpdate(prev, patch) {
    if (patch.data === undefined) return { ok: true }
    if (!isRecord(patch.data)) return { ok: false, error: 'directory 的 data 必须是对象' }
    const next = toData(patch.data, prev.data)
    if (patch.data.path !== undefined && !next.path) return { ok: false, error: '目录节点的 path 不能为空' }
    if (next.path.startsWith('@') && !parseAlias(next.path)) {
      return { ok: false, error: `未知的路径别名；可用 ${PATH_ALIASES.map((a) => '@' + a).join(' / ')}` }
    }
    const diagnostics: string[] = []
    if (prev.data.pathKind === 'absolute' && next.pathKind === 'relative') {
      diagnostics.push('路径从绝对改成了相对：授权范围会变成目标内的别名路径')
    }
    return { ok: true, data: next, ...(diagnostics.length ? { diagnostics } : {}) }
  },

  agentDoc: {
    summary: '目录节点——一条真实磁盘路径的授权声明；把目录交给 agent 读写，自己可以挂上游，也可以继续接下游。',
    createFields: 'title、data.path（相对路径用 @files/… / @workspace/… / @goal/…；只有外部目录才用绝对路径）',
    updateFields: 'title、data.path（pathKind 由路径自动推断）',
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
          ? (node.data.pathKind === 'relative' ? '相对 · ' : '绝对 · ') + clip(path, 42)
          : '声明一条真实路径，把一个目录交给 agent',
        ...(path ? {} : { blank: true }),
        project: { path, pathKind: node.data.pathKind, resolved, ...(node.data.pathBound === true ? { pathBound: true } : {}) },
      }
    },
  },
}


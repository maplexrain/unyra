/**
 * project（项目节点）——一条真实磁盘路径的授权声明。
 *
 * 叶子节点（`allowedChildren: []`）：它下面是磁盘目录，不是知识节点。
 * `pathKind` 由路径推断（与 V3 的 `projects.inferPathKind` 同口径；这里复制一份，
 * 是因为 V3 那个模块间接 import 了渲染层的 storage 门面，V4 不能反向依赖）。
 */

import type { NodeKindSpec, ProjectData } from '../types'
import { CARD_H } from '../canvasMetrics'
import { clip } from '../canvasText'
import { isRecord } from './shared'

/** 绝对路径判定：Windows 盘符 / UNC / POSIX 根 */
export function inferPathKind(raw: string): ProjectData['pathKind'] {
  const p = raw.trim()
  if (/^[a-zA-Z]:[\\/]/.test(p)) return 'absolute'
  if (/^\\\\/.test(p)) return 'absolute'
  if (p.startsWith('/')) return 'absolute'
  return 'relative'
}

function toData(raw: unknown, prev: ProjectData | null): ProjectData {
  const src = isRecord(raw) ? raw : {}
  const path = typeof src.path === 'string' ? src.path : (prev?.path ?? '')
  // pathKind 永远由路径推，不接受入参覆盖（同一路径不可能既是相对又是绝对）
  return { path: path.trim(), pathKind: inferPathKind(path) }
}

export const projectKind: NodeKindSpec<'project'> = {
  kind: 'project',
  label: '项目',
  maxParents: Infinity,
  allowedChildren: [],

  createData(input) {
    const src = isRecord(input) ? input : {}
    const data = toData(input, null)
    // 没提交 path = 空白项目卡；显式提交了才要求非空
    if (src.path === undefined) return { ok: true, data }
    if (typeof src.path !== 'string' || !data.path) {
      return { ok: false, error: '项目节点需要 path（相对工作目录或绝对路径）' }
    }
    return { ok: true, data }
  },

  validateUpdate(prev, patch) {
    if (patch.data === undefined) return { ok: true }
    if (!isRecord(patch.data)) return { ok: false, error: 'project 的 data 必须是对象' }
    const next = toData(patch.data, prev.data)
    if (patch.data.path !== undefined && !next.path) return { ok: false, error: '项目节点的 path 不能为空' }
    const diagnostics: string[] = []
    if (prev.data.pathKind === 'absolute' && next.pathKind === 'relative') {
      diagnostics.push('路径从绝对改成了相对：授权范围会变成当前工作目录下的相对路径')
    }
    return { ok: true, data: next, ...(diagnostics.length ? { diagnostics } : {}) }
  },

  agentDoc: {
    summary: '项目节点——一条真实磁盘路径的授权声明（叶子节点，下面不挂知识节点）。',
    createFields: 'title、data.path（相对工程目录或绝对路径）',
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
    width: 312,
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
        project: { path, pathKind: node.data.pathKind, resolved },
      }
    },
  },
}


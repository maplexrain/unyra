/**
 * Read-only V4 view of project nodes: the `project` node is the only entity; the old
 * `store.projects` pool is gone; everything here reads from the V4 single-node table.
 */
import type { LearnStore, ProjectNodeEntity, ProjectPathKind } from '../types'
import { getNode, getNodesByKind } from './selectors'
import { sanitizeSegment } from '../segments'
import { storageAbsPath, userPath } from '../../lib/storage'
import { canonicalProjectPath, resolveProjectPathRef } from '../pathAliases'
import type { NodeRecord } from './types'

export interface ProjectDirEntry {
  name: string
  isDirectory: boolean
}

export function inferPathKind(raw: string): ProjectPathKind {
  const p = (raw ?? '').trim()
  if (/^[a-zA-Z]:[\\/]/.test(p)) return 'absolute'
  if (/^\\\\/.test(p)) return 'absolute'
  if (p.startsWith('/')) return 'absolute'
  return 'relative'
}

export function sortProjectEntries(entries: readonly ProjectDirEntry[]): ProjectDirEntry[] {
  return [...entries].sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
    return a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true })
  })
}

function toEntity(rec: NodeRecord<'directory'>): ProjectNodeEntity {
  return {
    id: rec.id,
    goalId: rec.goalId,
    title: rec.title,
    path: canonicalProjectPath(rec.data.path),
    pathKind: rec.data.pathKind,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
  }
}

export function projectNodeById(store: LearnStore, id: string): ProjectNodeEntity | undefined {
  const rec = getNode(store, id)
  return rec?.kind === 'directory' ? toEntity(rec as NodeRecord<'directory'>) : undefined
}

export function projectsOf(store: LearnStore, goalId: string): ProjectNodeEntity[] {
  return getNodesByKind(store, 'directory')
    .filter((r) => r.goalId === goalId)
    .map((r) => toEntity(r))
}

function goalDirSeg(store: LearnStore, goalId: string): string | null {
  const goal = store.goals.find((g) => g.id === goalId)
  if (!goal) return null
  // Legacy goals keep the old root document directory; new goals (rootNodeId=null) use the goal name, and the goal is the workspace.
  const legacyRoot = goal.rootNodeId ? getNode(store, goal.rootNodeId) : null
  return sanitizeSegment(legacyRoot?.title || goal.title || goal.question || '未命名目标')
}

function normalizeRelSegs(rel: string): string[] | null {
  const out: string[] = []
  for (const seg of rel.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (!out.length) return null
      out.pop()
      continue
    }
    out.push(seg)
  }
  return out.length ? out : null
}

export function resolveProjectRoot(store: LearnStore, entity: ProjectNodeEntity): string | null {
  const raw = canonicalProjectPath(entity.path)
  if (!raw) return null
  const ref = resolveProjectPathRef(raw, { goalId: entity.goalId, nodeId: entity.id })
  if (ref) {
    if (ref.kind === 'absolute') return ref.path
    const withUser = userPath(ref.path)
    return withUser ? storageAbsPath(withUser) : null
  }
  // Bare relative paths still resolve under the old docs layout: legacy project directories are still there, so the root cannot be changed all at once.
  if (entity.pathKind === 'absolute') return raw
  const seg = goalDirSeg(store, entity.goalId)
  if (!seg) return null
  const rel = normalizeRelSegs(`docs/${seg}/${raw}`)
  if (!rel) return null
  const withUser = userPath(rel.join('/'))
  if (!withUser) return null
  return storageAbsPath(withUser)
}



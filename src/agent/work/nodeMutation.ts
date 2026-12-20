/**
 * Tracks successful node mutations in the current work run by observing sandbox api results.
 * The work manager feeds the resulting ledger to host.send so a delivery that created a doc/file
 * node but omitted `delivery` gets a loud warning instead of a silent `ok:true`.
 */
import type { V4NodeHost } from '../../learn/v4/nodeHost'
import { canonicalFileUrl, isAbsolutePath, parseAlias } from '../../learn/pathAliases'
import type { WorkNodeWrite } from './types'

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

function asText(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

/** Record one successful node mutation into the run ledger (map keyed by node id). */
export function collectNodeWrite(ledger: Map<string, WorkNodeWrite>, name: string, result: unknown): void {
  const r = asRecord(result)
  const nodes = Array.isArray(r.nodes) ? r.nodes : []
  if (name === 'node.createMany') {
    if (r.ok === false && !nodes.length) return
    for (const raw of nodes) {
      const item = asRecord(raw)
      const id = asText(item.id)
      if (!id) continue
      record(ledger, id, item.reused === true ? 'updated' : 'created', asText(item.title) || undefined)
    }
    return
  }
  if (r.ok === false) return
  if (name === 'node.create') {
    const node = asRecord(r.node)
    const id = asText(r.id) || asText(node.id)
    if (id) record(ledger, id, r.reused === true ? 'updated' : 'created', asText(node.title) || undefined)
    return
  }
  if (name === 'node.update') {
    const node = asRecord(r.node)
    const id = asText(node.id)
    if (id) record(ledger, id, 'updated', asText(node.title) || undefined)
    return
  }
  if (name === 'node.edit') {
    const id = asText(r.id)
    if (id) record(ledger, id, 'updated')
    return
  }
  if (name === 'node.delete') {
    const id = asText(r.deletedId)
    if (id) record(ledger, id, 'deleted')
  }
}

export interface NodeDeliveryRef {
  path: string
  goalId?: string
}

/**
 * Real delivery path for a node id:
 * - teaching documents (and node-only artifacts) use the `@docs/<nodeId>` alias;
 * - file nodes use their actual file path (`@files/…` or absolute) so the content browser opens
 *   the settled file and its viewer;
 * undefined when the node no longer exists.
 */
export function nodeDeliveryPath(nodes: V4NodeHost | undefined, id: string): NodeDeliveryRef | undefined {
  if (!nodes) return undefined
  try {
    const slice = nodes.slice()
    const node = slice.nodes[id]
    if (!node) return undefined
    const goalId = node.goalId || undefined
    if (node.kind === 'file') {
      const data = node.data as unknown as { url?: unknown; fileKind?: unknown }
      const url = typeof data.url === 'string' ? data.url.trim() : ''
      if (data.fileKind !== 'web' && url && !/^https?:\/\//i.test(url)) {
        const canon = canonicalFileUrl(url)
        if (isAbsolutePath(canon)) return { path: canon }
        if (parseAlias(canon)?.rest) {
          return { path: canon, ...(goalId ? { goalId } : {}) }
        }
      }
      return { path: `@docs/${node.id}`, ...(goalId ? { goalId } : {}) }
    }
    return { path: `@docs/${node.id}`, ...(goalId ? { goalId } : {}) }
  } catch {
    return undefined
  }
}

function record(
  ledger: Map<string, WorkNodeWrite>,
  id: string,
  action: WorkNodeWrite['action'],
  title?: string,
): void {
  const prev = ledger.get(id)
  if (prev && prev.action === 'created' && action === 'updated') return
  const fallbackTitle = !title && prev?.title ? { title: prev.title } : {}
  ledger.set(id, { id, action, ...(title ? { title } : fallbackTitle) })
}
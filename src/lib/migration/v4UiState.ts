/**
 * Migration finish-up: rewrite tabs / favorites / drafts / scroll positions from the old
 * `state.json` into the plain `nodeId` shape of Phase 3B-2a, so the runtime does not have to
 * normalize legacy fields.
 */
import type { MigrationContext } from './types'
import type { V3Snapshot } from './v3Source'
import { tabKey } from '../../learn/tabs'

const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null

export async function rewriteUiState(
  ctx: MigrationContext,
  snapshot: V3Snapshot,
  maps: Record<string, Record<string, string>>,
): Promise<string[]> {
  const state = await ctx.storage.readJson<Record<string, unknown>>(`${ctx.userDir}/state.json`).catch(() => null)
  if (!state) return []
  const all = Object.assign({}, ...Object.values(maps)) as Record<string, string>
  const mapId = (id: unknown): string => (typeof id === 'string' ? all[id] ?? id : '')

  const notes = new Map<string, string>()
  const supers = new Map<string, string>()
  for (const doc of snapshot.docs) {
    const host = doc.file.id ?? ''
    for (const n of doc.content.notes) notes.set(`${host}\u0000${n.name.toLowerCase()}`, mapId(n.id))
    for (const s of doc.content.superdocs) supers.set(`${host}\u0000${s.name.toLowerCase()}`, mapId(s.id))
  }

  const refOf = (raw: unknown): Record<string, unknown> | null => {
    const r = obj(raw)
    if (!r) return null
    const kind = r.kind
    if (kind === 'note') {
      const byName = typeof r.note === 'string' ? notes.get(`${r.nodeId ?? ''}\u0000${r.note.toLowerCase()}`) : undefined
      return { kind, nodeId: byName ?? mapId(r.nodeId) }
    }
    if (kind === 'super') {
      const byName = typeof r.name === 'string' ? supers.get(`${r.nodeId ?? ''}\u0000${r.name.toLowerCase()}`) : undefined
      return { kind, nodeId: byName ?? mapId(r.nodeId) }
    }
    if (kind === 'exam') {
      const exam = mapId(r.examId ?? r.nodeId)
      return { kind, nodeId: exam, ...(typeof r.attemptId === 'string' && r.attemptId ? { attemptId: r.attemptId } : {}) }
    }
    if (kind === 'outline' || kind === 'guide') {
      const old = typeof r.outlineId === 'string' ? r.outlineId : typeof r.nodeId === 'string' ? r.nodeId : ''
      const outline = all[old] ?? all[`o:${old}`] ?? mapId(old)
      return outline ? { kind, nodeId: outline, ...(typeof r.goalId === 'string' && r.goalId ? { goalId: r.goalId } : {}) } : null
    }
    if (kind === 'classroom') {
      const id = mapId(r.nodeId ?? r.classroomId)
      return id ? { kind, nodeId: id, ...(typeof r.goalId === 'string' && r.goalId ? { goalId: r.goalId } : {}) } : null
    }
    if (kind === 'video') {
      const nodeId = mapId(r.nodeId ?? r.videoNodeId)
      return {
        kind,
        ...(nodeId ? { nodeId } : {}),
        ...(typeof r.videoId === 'string' && r.videoId ? { videoId: r.videoId } : {}),
        ...(typeof r.goalId === 'string' && r.goalId ? { goalId: r.goalId } : {}),
      }
    }
    if (kind === 'teach') {
      return { ...r, nodeId: mapId(r.nodeId) }
    }
    if (kind === 'ws') return null
    return r
  }

  const keyMap = new Map<string, string>()
  const convTab = (raw: unknown): unknown => {
    const t = obj(raw)
    const ref = refOf(t?.ref)
    if (!t || !ref) return raw
    const next = { ...t, ref, id: tabKey(ref as never) }
    if (typeof t.id === 'string') keyMap.set(t.id, next.id as string)
    return next
  }
  const convTabs = (v: unknown): unknown => (Array.isArray(v) ? v.map(convTab) : v)

  const area = obj(state.docArea)
  if (area) {
    if (Array.isArray(area.groups)) {
      area.groups = area.groups.map((g) => {
        const group = obj(g)
        return group ? { ...group, tabs: convTabs(group.tabs) } : g
      })
    }
    if (obj(area.tabOwners)) {
      const owners = obj(area.tabOwners)!
      const next: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(owners)) next[keyMap.get(k) ?? k] = v
      area.tabOwners = next
    }
    if (Array.isArray(area.groups)) {
      area.groups = area.groups.map((g) => {
        const group = obj(g)
        if (!group || typeof group.active !== 'string') return g
        return { ...group, active: keyMap.get(group.active) ?? group.active }
      })
    }
  }

  if (Array.isArray(state.favorites)) {
    state.favorites = state.favorites.map((f) => {
      const fav = obj(f)
      const ref = refOf(fav)
      return fav && ref ? { ...fav, ...ref } : f
    })
  }
  if (obj(state.drafts)) {
    const drafts = obj(state.drafts)!
    state.drafts = Object.fromEntries(
      Object.entries(drafts).map(([k, d]) => {
        const entry = obj(d)
        return [keyMap.get(k) ?? k, entry ? { ...entry, nodeId: mapId(entry.nodeId) } : d]
      }),
    )
  }
  if (obj(state.docScroll)) {
    const scroll = obj(state.docScroll)!
    state.docScroll = Object.fromEntries(Object.entries(scroll).map(([k, v]) => [keyMap.get(k) ?? k, v]))
  }

  const ok = await ctx.storage.writeJson(`${ctx.userDir}/state.json`, state)
  return ok ? ['state.json'] : []
}

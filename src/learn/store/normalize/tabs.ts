/** Deserialization of tabs and the local file list: tabs pointing at things that no longer exist are dropped outright; local files only validate shape, not disk. */

import { isAlwaysPinnedRef, newBlankKey, newWebKey, tabKey } from '../../tabs'
import type { DocScroll, DocView, FavoriteItem, FavoriteRef, KnowledgeNode, LearnTab, LocalFile, TabRef } from '../../types'
import type { Exam } from '../../exam'
import type { AgentProfileId } from '../../../agent/agentProfile'
import { sortLocalFiles } from '../../localfiles'
import { favoriteKey } from '../../favorites'
import { isSafeAgentBrowserScope } from '../../../../shared/agentWebScope'

/* ---------- Tabs and local file list ---------- */

/**
 * Validate the tab list: tabs pointing at nonexistent things are dropped outright.
 *
 * Why validate rather than accept verbatim: state.json can be hand-edited, and a node may have
 * been deleted on another machine (or another user's data directory). Keeping a tab pointing at
 * empty space opens to a blank page, and the user only thinks 'the file is broken' — better not
 * recognize it on the spot.
 *
 * Per-tab validation is extracted for learn/groups' normalizeDocs: the grouping layer manages
 * structure only (which tab is in which group); 'does the thing this tab points at still exist'
 * is the store's job.
 */
export function normalizeTab(raw: unknown, byId: Map<string, KnowledgeNode>): LearnTab | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const ref = normalizeTabRef(r.ref, byId)
  if (!ref) return null
  // View lives only on the tab (LearnTab.view): the view in legacy state.json (both tab layer and ref layer,
  // a leftover from the dual-tab era) is consolidated here onto the tab layer and stripped from the ref; the tab id is recomputed by tabKey —
  // the two dual tabs of the same document now collide into one, deduped and merged by normalizeDocs' 'same id, keep first'.
  const rawRef = (r.ref ?? {}) as Record<string, unknown>
  const view: DocView | undefined =
    r.view === 'source' || r.view === 'preview'
      ? r.view
      : rawRef.view === 'source' || rawRef.view === 'preview'
        ? rawRef.view
        : undefined
  const id = tabKey(ref)
  const pinned = isAlwaysPinnedRef(ref)
    ? true
    : r.pinned === true
      ? true
      : r.pinned === false
        ? false
        : undefined
  return {
    id,
    ref,
    ...(view ? { view } : {}),
    ...(pinned !== undefined ? { pinned } : {}),
    createdAt:
      typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) ? r.createdAt : Date.now(),
  }
}

function normalizeTabRef(raw: unknown, byId: Map<string, KnowledgeNode>): TabRef | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (r.kind === 'local') {
    if (!(typeof r.path === 'string' && r.path)) return null
    return {
      kind: 'local',
      path: r.path,
      ...(typeof r.title === 'string' && r.title ? { title: r.title } : {}),
      ...(typeof r.fileNodeId === 'string' && r.fileNodeId ? { fileNodeId: r.fileNodeId } : {}),
      ...(typeof r.goalId === 'string' && r.goalId ? { goalId: r.goalId } : {}),
    }
  }
  // Web tabs carry no node: only http(s) and empty (start page) are recognized; a missing identity key is filled on site (tabs are independent)
  if (r.kind === 'web') {
    const url = typeof r.url === 'string' ? r.url : ''
    if (url && !/^https?:\/\//i.test(url)) return null
    const key = typeof r.key === 'string' && r.key ? r.key : newWebKey()
    const owner = r.owner === 'agent' ? 'agent' : undefined
    if (owner === 'agent') {
      // An agent tab's scope is the root of data isolation: an invalid id is not accepted, never falls back to a user tab
      const agentId = typeof r.agentId === 'string' ? r.agentId : ''
      if (!isSafeAgentBrowserScope(agentId)) return null
      return { kind: 'web', url, key, owner: 'agent', agentId }
    }
    return { kind: 'web', url, key }
  }
  // Settings, user, terminal, usage, and schedule pages: one global copy each, no 'reference' to validate; accepted when shape is right
  if (r.kind === 'settings' || r.kind === 'user' || r.kind === 'terminal' || r.kind === 'usage' || r.kind === 'schedule' || r.kind === 'knowledge') return { kind: r.kind }
  // Plugin config page: pluginId is the uuid directory name, pageId the in-plugin page id; ones missing pluginId are dropped
  if (r.kind === 'pluginPage') {
    const pluginId = typeof r.pluginId === 'string' ? r.pluginId.trim() : ''
    if (!pluginId) return null
    const pageId = typeof r.pageId === 'string' && r.pageId.trim() ? r.pageId.trim() : undefined
    return { kind: 'pluginPage', pluginId, ...(pageId ? { pageId } : {}) }
  }
  // Video learning (experiment): likewise one global copy. A video tab bound to a goal carries goalId (the group's ownership criterion,
  // see the video branch in groups/goals); it is not identity (tabKey looks at videoId only), dropped when shape is wrong
  if (r.kind === 'video') {
    const videoId = typeof r.videoId === 'string' && r.videoId.trim() ? r.videoId.trim() : ''
    const nodeId =
      typeof r.nodeId === 'string' && r.nodeId.trim()
        ? r.nodeId.trim()
        : typeof r.videoNodeId === 'string' && r.videoNodeId.trim()
          ? r.videoNodeId.trim()
          : ''
    const goalId = typeof r.goalId === 'string' && r.goalId.trim() ? r.goalId.trim() : ''
    return nodeId
      ? { kind: 'video', nodeId, ...(videoId ? { videoId } : {}), ...(goalId ? { goalId } : {}) }
      : videoId
        ? { kind: 'video', videoId, ...(goalId ? { goalId } : {}) }
        : { kind: 'video' }
  }
  // Plugin document tab: pure static document, no reference to validate
  // Memory tab: one per goal; without goalId (or not a string) it cannot be claimed, dropped
  if (r.kind === 'mind') {
    const goalId = typeof r.goalId === 'string' ? r.goalId : ''
    return goalId ? { kind: 'mind', goalId } : null
  }
  // Built-in prompt read-only tab: whether the file still exists is judged at page render; here shape is validated only
  if (r.kind === 'prompt') {
    const agentId = typeof r.agentId === 'string' ? r.agentId.trim() : ''
    const fileId = typeof r.fileId === 'string' ? r.fileId.trim() : ''
    const title = typeof r.title === 'string' ? r.title.trim() : ''
    if (!agentId || !fileId) return null
    return {
      kind: 'prompt',
      agentId: agentId as AgentProfileId,
      layer: r.layer === 'work' ? 'work' : 'role',
      fileId,
      title: title || fileId,
    }
  }
  // Legacy 'agent settings' tab (the global super-tutor settings, kind deleted): merged into the unified settings page's agent subsection
  if (r.kind === 'agentSettings') return { kind: 'settings' }
  // Single-agent settings tab: agentId is the whole identity to claim it; without it the settings' owner cannot be shown, dropped
  if (r.kind === 'agentProfile') {
    const agentId = typeof r.agentId === 'string' ? r.agentId.trim() : ''
    return agentId ? { kind: 'agentProfile', agentId: agentId as AgentProfileId } : null
  }
  if (r.kind === 'classroom') {
    const nodeId =
      typeof r.nodeId === 'string' && r.nodeId.trim()
        ? r.nodeId.trim()
        : typeof r.classroomId === 'string' && r.classroomId.trim()
          ? r.classroomId.trim()
          : ''
    const goalId = typeof r.goalId === 'string' && r.goalId ? r.goalId : undefined
    return nodeId ? { kind: 'classroom', nodeId, ...(goalId ? { goalId } : {}) } : null
  }
  if (r.kind === 'agentTeam') {
    const goalId = typeof r.goalId === 'string' && r.goalId.trim() ? r.goalId.trim() : undefined
    return { kind: 'agentTeam', ...(goalId ? { goalId } : {}) }
  }
  if (r.kind === 'blank') {
    return { kind: 'blank', key: typeof r.key === 'string' && r.key ? r.key : newBlankKey() }
  }
  // Legacy outline guide tab: outline nodes were removed, this tab type is no longer restored.
  const nodeId = typeof r.nodeId === 'string' ? r.nodeId : ''
  if (r.kind === 'outline') {
    const goalId = typeof r.goalId === 'string' && r.goalId ? r.goalId : undefined
    return nodeId ? { kind: 'outline', nodeId, ...(goalId ? { goalId } : {}) } : null
  }
  // Paper: nodeId is the paper node; legacy-shape examId is a fallback. Missing attemptId = open the original paper.
  if (r.kind === 'exam') {
    const examId =
      nodeId || (typeof r.examId === 'string' && r.examId ? r.examId : '')
    const attemptId = typeof r.attemptId === 'string' && r.attemptId ? r.attemptId : undefined
    return examId ? { kind: 'exam', nodeId: examId, ...(attemptId ? { attemptId } : {}) } : null
  }
  if (r.kind === 'note') {
    const legacyNote = typeof r.note === 'string' ? r.note : ''
    const host = byId.get(nodeId)
    const target = legacyNote
      ? (host?.notes ?? []).find((n) => n.name.toLowerCase() === legacyNote.toLowerCase())
      : [...byId.values()].flatMap((n) => n.notes ?? []).find((n) => n.id === nodeId)
    return target ? { kind: 'note', nodeId: target.id } : null
  }
  if (r.kind === 'super') {
    const legacyName = typeof r.name === 'string' ? r.name : ''
    const host = byId.get(nodeId)
    const target = legacyName
      ? (host?.superdocs ?? []).find((n) => n.name.toLowerCase() === legacyName.toLowerCase())
      : [...byId.values()].flatMap((n) => n.superdocs ?? []).find((n) => n.id === nodeId)
    return target ? { kind: 'super', nodeId: target.id } : null
  }
  const node = byId.get(nodeId)
  if (!node) return null
  if (r.kind === 'teach') return { kind: 'teach', nodeId }
  // Workspace internal file: accepted if the node exists (checked above); whether the file itself is on disk is **not checked** —
  // same discipline as local files (checking existence hits disk one by one, and this step is on the startup critical path),
  // when it cannot be read on open, LocalDoc says 'file gone' and closes the tab. seg is all that null-checking requires.
  if (r.kind === 'ws') {
    const seg = typeof r.seg === 'string' ? r.seg.trim().replace(/\\/g, '/') : ''
    if (!seg || seg.startsWith('/') || seg.split('/').some((s) => !s || s === '.' || s === '..')) return null
    return { kind: 'ws', nodeId, seg }
  }
  return null
}

/**
 * The 'how far read' table: key is tab id, value is pixel position.
 *
 * Only finite, non-negative numbers are recognized — a hand-edited state.json stuffed with a NaN
 * or negative should fall back to 'read from the top', instead of making the whole state
 * unreadable. Keys are not validated: the thing the tab id points at may be gone (that node
 * deleted), and one extra unread row in this table is harmless; the tab itself is dropped on
 * normalization.
 */
export function normalizeDocScroll(raw: unknown): DocScroll {
  if (!raw || typeof raw !== 'object') return {}
  const out: DocScroll = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key || typeof value !== 'number' || !Number.isFinite(value) || value < 0) continue
    out[key] = Math.round(value)
  }
  return out
}

/**
 * Local file list: validate shape only (non-empty path), **do not check whether the file still
 * exists**.
 *
 * Checking existence hits disk one by one, and this step is on the startup critical path; files
 * in the list being deleted later is normal, and reporting 'file gone' and removing it on open
 * costs far less.
 */
export function normalizeLocalFiles(raw: unknown): LocalFile[] {
  if (!Array.isArray(raw)) return []
  const now = Date.now()
  const out: LocalFile[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const r = item as Record<string, unknown>
    const path = typeof r.path === 'string' ? r.path : ''
    if (!path) continue
    if (out.some((f) => f.path === path)) continue
    const name = typeof r.name === 'string' && r.name ? r.name : path
    out.push({ path, name, openedAt: typeof r.openedAt === 'number' && Number.isFinite(r.openedAt) ? r.openedAt : now })
  }
  return sortLocalFiles(out)
}

/**
 * Registry of favorite groups: non-empty strings only (trim / 64-char cap), one per same name,
 * order kept. The group name also lives on members (FavoriteItem.group); here the registry records
 * 'the group itself' — an empty group exists through it.
 */
export function normalizeFavGroups(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const name = item.trim().slice(0, 64)
    if (!name || out.includes(name)) continue
    out.push(name)
  }
  return out
}

/**
 * Favorites list: same discipline as tabs — favorites pointing at nonexistent things are dropped
 * on the spot (node deleted, note renamed, exam record cleared, the favorite becomes an empty
 * pointer); web recognizes http(s) only; local files validate shape only (later deletion is
 * normal, reported on open). One entry per identity, order kept (favorite order is list order).
 */
export function normalizeFavorites(
  raw: unknown,
  byId: Map<string, KnowledgeNode>,
  exams: Exam[],
): FavoriteItem[] {
  if (!Array.isArray(raw)) return []
  const now = Date.now()
  const out: FavoriteItem[] = []
  const push = (ref: FavoriteRef, at: number, group?: string): void => {
    if (out.some((f) => favoriteKey(f) === favoriteKey(ref))) return
    // Group name is an attachment for display and management (see learn/favorites): treated as absent when shape is wrong
    const g = typeof group === 'string' ? group.trim().slice(0, 64) : ''
    out.push({ ...ref, at: Number.isFinite(at) && at > 0 ? at : now, ...(g ? { group: g } : {}) })
  }
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const r = item as Record<string, unknown>
    const at = typeof r.at === 'number' ? r.at : NaN
    const group = typeof r.group === 'string' ? r.group : undefined
    if (r.kind === 'local') {
      if (typeof r.path === 'string' && r.path) {
        push({ kind: 'local', path: r.path, ...(typeof r.title === 'string' && r.title ? { title: r.title } : {}) }, at, group)
      }
      continue
    }
    if (r.kind === 'web') {
      if (typeof r.url === 'string' && /^https?:\/\//i.test(r.url)) {
        const fav: FavoriteRef = { kind: 'web', url: r.url }
        // Title and site icon are display info recorded at favoriting time (see the web branch of types); dropped / truncated when shape is wrong or too long
        if (typeof r.title === 'string' && r.title.trim()) fav.title = r.title.trim().slice(0, 200)
        if (typeof r.icon === 'string' && /^https?:\/\//i.test(r.icon)) fav.icon = r.icon
        push(fav, at, group)
      }
      continue
    }
    const nodeId = typeof r.nodeId === 'string' ? r.nodeId : ''
    const node = byId.get(nodeId)
    if (r.kind === 'teach') {
      if (node) push({ kind: 'teach', nodeId }, at, group)
    } else if (r.kind === 'outline') push({ kind: 'outline', nodeId }, at, group)
    else if (r.kind === 'note') {
      const legacyNote = typeof r.note === 'string' ? r.note : ''
      const target = legacyNote
        ? (node?.notes ?? []).find((n) => n.name.toLowerCase() === legacyNote.toLowerCase())
        : [...byId.values()].flatMap((n) => n.notes ?? []).find((n) => n.id === nodeId)
      if (target) push({ kind: 'note', nodeId: target.id }, at, group)
    } else if (r.kind === 'super') {
      const legacyName = typeof r.name === 'string' ? r.name : ''
      const target = legacyName
        ? (node?.superdocs ?? []).find((n) => n.name.toLowerCase() === legacyName.toLowerCase())
        : [...byId.values()].flatMap((n) => n.superdocs ?? []).find((n) => n.id === nodeId)
      if (target) push({ kind: 'super', nodeId: target.id }, at, group)
    } else if (r.kind === 'exam') {
      const examId =
        nodeId || (typeof r.examId === 'string' ? r.examId : '')
      const attemptId = typeof r.attemptId === 'string' && r.attemptId ? r.attemptId : undefined
      const exam = exams.find((e) => e.id === examId)
      if (exam && attemptId && !exam.attempts.some((a) => a.id === attemptId)) continue
      if (exam) push({ kind: 'exam', nodeId: examId, ...(attemptId ? { attemptId } : {}) }, at, group)
    }
  }
  return out
}

import type { ChipPayload } from '../lib/chipSyntax'
import type { FavoriteItem, FavoriteRef, TabRef } from './types'
import { fileNameOf, newWebKey } from './tabs'
import { t } from '../i18n'

/**
 * Pure favorites logic: what one favorite points at, how identity is recognized, how to add /
 * remove.
 *
 * Its own module for the same reason as learn/tabs: these judgments are all pure functions,
 * pin-downable by unit tests; and favorites have **three entries** (tab right-click menu, the star
 * on the web address bar, the remove button in the sidebar favorites area), so the logic should
 * live in one place only.
 *
 * Identity shares the same prefix set as tabKey (t:/n:/s:/e:/o:/l:); web favorites use **u: +
 * URL** — a tab's identity is the key at open time (the same URL can open several tabs), while a
 * favorite's identity is the URL itself (the favorited thing is 'this page'). So 'one thing
 * favorited once' still compares strings only.
 */

/** One favorite's identity (prefix aligned with tabKey; web is u: + URL) */
export function favoriteKey(ref: FavoriteRef): string {
  if (ref.kind === 'teach') return 't:' + ref.nodeId
  if (ref.kind === 'note') return 'n:' + ref.nodeId
  if (ref.kind === 'super') return 's:' + ref.nodeId
  if (ref.kind === 'exam') return 'e:' + ref.nodeId + ':' + (ref.attemptId ?? '')
  if (ref.kind === 'outline') return 'o:' + ref.nodeId
  if (ref.kind === 'local') return 'l:' + ref.path
  return 'u:' + ref.url
}

/**
 * Favorite identity of what the tab points at; the start page (no URL yet) has nothing
 * favoritable and returns null.
 * Guard context, report, and system pages (settings / usage / memory / tutor settings / new
 * goal) are likewise not favoritable (they are not 'some piece of content'). Workspace internal
 * files (ws) also do not enter favorites: the favorite set is the identity system for 'external
 * things' (original requirement — project files 'must not be treated as external files'); the
 * quick entry to internal files is their project itself and recent opens. A new-file tab is also
 * not favoritable: it has no landing point yet, and favoriting a 'file that does not exist yet'
 * is meaningless — after saving it becomes a local tab, at which point favoriting applies.
 */
export function favoriteKeyOfTab(ref: TabRef): string | null {
  if (
    ref.kind === 'video' ||
    ref.kind === 'sponsors' ||
    ref.kind === 'vim' ||
    ref.kind === 'settings' ||
    ref.kind === 'pluginPage' ||
    ref.kind === 'user' ||
    ref.kind === 'terminal' ||
    ref.kind === 'usage' ||
    ref.kind === 'schedule' ||
    ref.kind === 'mind' ||
    ref.kind === 'agentProfile' ||
    ref.kind === 'prompt' ||
    ref.kind === 'blank' ||
    ref.kind === 'draft' ||
    ref.kind === 'classroom' ||
    ref.kind === 'agentTeam' ||
    ref.kind === 'knowledge'
  )
    return null
  if (ref.kind === 'web') return ref.url ? favoriteKey(ref) : null
  return favoriteKey(ref)
}

/** Tab -> favorite: web keeps the URL only; start page and system tabs return null (nothing favoritable) */
export function favoriteRefOfTab(ref: TabRef): FavoriteRef | null {
  if (ref.kind === 'web') return ref.url ? { kind: 'web', url: ref.url } : null
  if (
    ref.kind === 'video' ||
    ref.kind === 'sponsors' ||
    ref.kind === 'vim' ||
    ref.kind === 'settings' ||
    ref.kind === 'pluginPage' ||
    ref.kind === 'user' ||
    ref.kind === 'terminal' ||
    ref.kind === 'usage' ||
    ref.kind === 'schedule' ||
    ref.kind === 'mind' ||
    ref.kind === 'agentProfile' ||
    ref.kind === 'prompt' ||
    ref.kind === 'blank' ||
    ref.kind === 'draft' ||
    ref.kind === 'classroom' ||
    ref.kind === 'agentTeam' ||
    ref.kind === 'knowledge'
  )
    return null
  return ref
}

/** Favorite -> tab: web opens a fresh tab on site (key is the identity generated at open time, see learn/tabs) */
export function tabRefOfFavorite(ref: FavoriteRef): TabRef {
  if (ref.kind === 'web') return { kind: 'web', url: ref.url, key: newWebKey() }
  return ref
}

/** Favorite / unfavorite: if already favorited (compare identity) remove it; otherwise append to the list tail */
export function toggleFavorite(list: FavoriteItem[], ref: FavoriteRef, at: number): FavoriteItem[] {
  const key = favoriteKey(ref)
  const rest = list.filter((f) => favoriteKey(f) !== key)
  return rest.length === list.length ? [...list, { ...ref, at }] : rest
}

/** Remove one favorite (the remove button in the sidebar favorites area) */
export function removeFavorite(list: FavoriteItem[], key: string): FavoriteItem[] {
  return list.filter((f) => favoriteKey(f) !== key)
}

/* ---------- Group folders (for managing web favorites) ---------- */

/** Group name cleanup rule: trim edges, cap length; empty string means 'no group' */
const cleanGroup = (raw: string): string | undefined => {
  const name = raw.trim().slice(0, 64)
  return name || undefined
}

/** Move one favorite into a group (group null = back to top level); the group is the favorite's own property, registered nowhere else */
export function setFavoriteGroup(list: FavoriteItem[], key: string, group: string | null): FavoriteItem[] {
  const next = cleanGroup(group ?? '') ?? undefined
  return list.map((f) => {
    if (favoriteKey(f) !== key) return f
    const item: FavoriteItem = { ...f }
    if (next) item.group = next
    else delete item.group
    return item
  })
}

/** Rename a group: members follow verbatim (the group name is the identity; the group string on members gets a fresh copy) */
export function renameFavoriteGroup(list: FavoriteItem[], from: string, to: string): FavoriteItem[] {
  const next = cleanGroup(to)
  if (!next || next === from) return list
  return list.map((f) => (f.group === from ? { ...f, group: next } : f))
}

/** Disband a group: members return to top level, no favorite itself is dropped */
export function removeFavoriteGroup(list: FavoriteItem[], group: string): FavoriteItem[] {
  return list.map((f) => {
    if (f.group !== group) return f
    const item: FavoriteItem = { ...f }
    delete item.group
    return item
  })
}

/** Rename a web favorite's display name (page title stored at favoriting time, see the web branch of types) */
export function renameWebFavorite(list: FavoriteItem[], key: string, title: string): FavoriteItem[] {
  const name = title.trim().slice(0, 200)
  if (!name) return list
  return list.map((f) => (favoriteKey(f) === key && f.kind === 'web' ? { ...f, title: name } : f))
}

/**
 * Create a group (append a registry entry): the group name lives on members; here the registry
 * records 'the group itself', so an empty group can exist too. An existing name returns as-is
 * (no duplicate registration, no error).
 */
export function createFavoriteGroup(groups: string[], name: string): string[] {
  const clean = name.trim().slice(0, 64)
  if (!clean || groups.includes(clean)) return groups
  return [...groups, clean]
}

/** Favorite -> chip reference (payload dragged to the chat input / document area, see lib/chipSyntax); null when unrecognized */
export function chipPayloadOfFavorite(ref: FavoriteRef): ChipPayload | null {
  switch (ref.kind) {
    case 'teach':
      return { type: 'doc', nodeId: ref.nodeId }
    case 'note':
      return { type: 'note', nodeId: ref.nodeId }
    case 'super':
      return { type: 'super', nodeId: ref.nodeId }
    case 'exam':
      // Favorites hold only 'a one-time copy': same rule as tabs, persisted as attempt type (opener opens a copy tab)
      return { type: 'attempt', nodeId: ref.nodeId, examId: ref.nodeId, attemptId: ref.attemptId ?? '' }
    case 'outline':
      // Structural pages are goal-level canvas tabs, not draggable document references
      return null
    case 'local':
      return { type: 'local', path: ref.path, title: fileNameOf(ref.path) }
    case 'web':
      return { type: 'web', url: ref.url, title: ref.title ?? hostOf(ref.url) }
  }
}

/** URL host; returned as-is when it cannot be parsed (the chip title is display info only) */
function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

/**
 * Name shown on a favorite row: same idea as tabTitle — titles are all looked up **live** (node
 * name, exam name are alive), favorites store no title, so after a rename the favorite follows
 * the new name instead of rotting on the old one. Web shows the domain (same fallback as the
 * tab bar); local files show the file name.
 */
export function favoriteTitle(
  ref: FavoriteRef,
  nodeTitle: (nodeId: string) => string | undefined,
  examTitle?: (examId: string, attemptId: string) => string | undefined,
): string {
  if (ref.kind === 'teach') return nodeTitle(ref.nodeId) ?? t('已删除的节点')
  if (ref.kind === 'note') return nodeTitle(ref.nodeId) ?? t('已删除的笔记')
  if (ref.kind === 'super') return nodeTitle(ref.nodeId) ?? t('已删除的超级文档')
  if (ref.kind === 'exam') {
    const tVal = examTitle?.(ref.nodeId, ref.attemptId ?? '')
    return tVal ?? (ref.attemptId ? t('试卷副本') : t('试卷'))
  }
  if (ref.kind === 'outline') return (nodeTitle(ref.nodeId) ?? t('已删除的节点')) + t(' · 结构')
  if (ref.kind === 'web') {
    // Page title recorded at favoriting time wins; if not recorded (page still loading then), fall back to the domain
    if (ref.title) return ref.title
    try {
      return new URL(ref.url).host
    } catch {
      return ref.url
    }
  }
  return fileNameOf(ref.path)
}

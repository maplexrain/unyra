import { useCallback, useMemo } from 'react'
import type { DocView, FavoriteRef, LearnStore, LearnTab, TabRef, WebTabMeta } from '../../../learn/types'
import {
  favoriteKey,
  favoriteKeyOfTab,
  favoriteRefOfTab,
  favoriteTitle,
  removeFavorite as removeFromFavorites,
  removeFavoriteGroup,
  renameFavoriteGroup,
  renameWebFavorite,
  setFavoriteGroup,
  createFavoriteGroup,
  tabRefOfFavorite,
  toggleFavorite as toggleInFavorites,
} from '../../../learn/favorites'
import { nodeById } from '../../../learn/v4/view'

/** Host capabilities and data the favorites domain needs */
export interface FavoritesDeps {
  store: LearnStore
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  /** Live title and site icon of the web tab (taken at the moment toggleTabFavorite favorites it) */
  webMeta: Record<string, WebTabMeta>
  examTabTitle: (examId: string, attemptId: string) => string | undefined
  openTab: (ref: TabRef, preferredView?: DocView) => void
}

/* ---------- Favorites (tab context menu / address bar star / sidebar favorites area, see learn/favorites) ---------- */
export function useFavorites({ store, getLatest, set, webMeta, examTabTitle, openTab }: FavoritesDeps) {
  /** Set of favorited identities: all three entries' 'is it favorited' check it */
  const favoriteKeys = useMemo(
    () => new Set((store.favorites ?? []).map((f) => favoriteKey(f))),
    [store.favorites],
  )

  const isTabFavorite = useCallback(
    (ref: TabRef) => {
      const key = favoriteKeyOfTab(ref)
      return !!key && favoriteKeys.has(key)
    },
    [favoriteKeys],
  )

  /** The address-bar star's one query: is this page (url) favorited */
  const isUrlFavorite = useCallback(
    (url: string) => !!url && favoriteKeys.has(favoriteKey({ kind: 'web', url })),
    [favoriteKeys],
  )

  /**
   * Favorite / unfavorite (tab context menu): the start page has no url, cannot be
   * favored, leave it alone. For web, also record this page's live title and site icon
   * into the favorite — the favorites list shows them, not the bare url (title has no
   * live data source to look up, so it is stored at favorite time, see learn/favorites);
   * extra is given directly by the address-bar star, while the tab context menu looks it
   * up fresh from webMeta.
   */
  const toggleTabFavorite = useCallback(
    (tab: Pick<LearnTab, 'id' | 'ref'>, extra?: { title?: string; icon?: string }) => {
      const fav = favoriteRefOfTab(tab.ref)
      if (!fav) return
      const m = tab.ref.kind === 'web' ? webMeta[tab.id] : undefined
      const title = extra?.title ?? m?.title
      const icon = extra?.icon ?? m?.favicon
      const full: FavoriteRef =
        fav.kind === 'web'
          ? { ...fav, ...(title ? { title: title.slice(0, 200) } : {}), ...(icon ? { icon } : {}) }
          : fav
      const s = getLatest()
      set({ ...s, favorites: toggleInFavorites(s.favorites ?? [], full, Date.now()) })
    },
    [getLatest, set, webMeta],
  )

  /** Address-bar star: favorites the current url (same path as the tab context menu); this page's title and icon are recorded along */
  const toggleUrlFavorite = useCallback(
    (url: string, extra?: { title?: string; icon?: string }) =>
      toggleTabFavorite({ id: '', ref: { kind: 'web', url, key: '' } }, extra),
    [toggleTabFavorite],
  )

  /** Click a row in the favorites area: convert to a tab on the spot (web opens a new tab) and go through the **same** openTab as elsewhere */
  const openFavorite = useCallback((ref: FavoriteRef) => openTab(tabRefOfFavorite(ref)), [openTab])

  /** Remove a row from the favorites list (the sidebar favorites area's remove key; the favorite's × does not touch the document itself) */
  const dropFavorite = useCallback(
    (ref: FavoriteRef) => {
      const s = getLatest()
      set({ ...s, favorites: removeFromFavorites(s.favorites ?? [], favoriteKey(ref)) })
    },
    [getLatest, set],
  )

  /*
   * Favorite grouping and renaming (see learn/favorites's group section). Group names
   * are registered in favGroups and also grown on the members: moving into a group
   * name not yet registered registers it along the way (the dragged 'new group' goes
   * through this path too); deleting a group = remove from the registry + remove the
   * member's group (no favorite is lost).
   */
  const setFavGroup = useCallback(
    (ref: FavoriteRef, group: string | null) => {
      const s = getLatest()
      const next = setFavoriteGroup(s.favorites ?? [], favoriteKey(ref), group)
      const groups =
        group && !(s.favGroups ?? []).includes(group.trim())
          ? createFavoriteGroup(s.favGroups ?? [], group)
          : s.favGroups ?? []
      set({ ...s, favorites: next, favGroups: groups })
    },
    [getLatest, set],
  )
  const createFavGroup = useCallback(
    (name: string) => {
      const s = getLatest()
      set({ ...s, favGroups: createFavoriteGroup(s.favGroups ?? [], name) })
    },
    [getLatest, set],
  )
  const renameFavGroup = useCallback(
    (from: string, to: string) => {
      const next = to.trim().slice(0, 64)
      if (!next || next === from) return
      const s = getLatest()
      set({
        ...s,
        favGroups: (s.favGroups ?? []).map((g) => (g === from ? next : g)),
        // The group name is also the marker on the member: members change together
        favorites: renameFavoriteGroup(s.favorites ?? [], from, next),
      })
    },
    [getLatest, set],
  )
  const removeFavGroup = useCallback(
    (group: string) => {
      const s = getLatest()
      set({
        ...s,
        favGroups: (s.favGroups ?? []).filter((g) => g !== group),
        favorites: removeFavoriteGroup(s.favorites ?? [], group),
      })
    },
    [getLatest, set],
  )
  const renameFavTitle = useCallback(
    (ref: FavoriteRef, title: string) => {
      const s = getLatest()
      set({ ...s, favorites: renameWebFavorite(s.favorites ?? [], favoriteKey(ref), title) })
    },
    [getLatest, set],
  )

  /** Favorite row title: node name and exam name are both looked up live (renaming carries the favorite to the new name) */
  const favoriteTitleOf = useCallback(
    (ref: FavoriteRef) => favoriteTitle(ref, (id) => nodeById(store, id)?.title, examTabTitle),
    [store, examTabTitle],
  )

  return {
    isTabFavorite,
    isUrlFavorite,
    toggleTabFavorite,
    toggleUrlFavorite,
    openFavorite,
    dropFavorite,
    setFavGroup,
    createFavGroup,
    renameFavGroup,
    removeFavGroup,
    renameFavTitle,
    favoriteTitleOf,
  }
}

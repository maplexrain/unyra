/**
 * Host implementation for the tab context menu 'generate node': persist (see learn/web/webNode) +
 * fill a body snapshot on the spot + open the topology overlay focused on it.
 *
 * Why the on-the-spot snapshot too: WebPage writes its cache only on `did-stop-loading`, and when
 * the user clicks this item the page has long finished loading — no more event, so the node would
 * be an empty card. Here we ask the still-alive guest element (the table in the registry) directly
 * for a body segment.
 *
 * If no guest is reachable (tab cold-unloaded / page not fully loaded) write nothing: on the next
 * successful load WebPage refills the cache itself (the tab is already attached to this card, see
 * cacheNodeId).
 */
import { useCallback, useEffect } from 'react'
import type { LearnStore, LearnTab } from '../../../learn/types'
import type { NodeRecord } from '../../../learn/v4/types'
import { updateWebNode } from '../../../learn/v4/view'
import { findTab } from '../../../learn/groups/focus'
import { tabTitle } from '../../../learn/tabs'
import { makeWebNode } from '../../../learn/web/webNode'
import { buildWebSnapshotScript } from '../../../learn/web/guestSnapshot'
import { buildPageIdentityScript } from '../../../learn/web/webIdentity'
import { grabIcon, grabPageShot } from '../../../learn/web/webShot'
import { tabIdByWcId, webviewOf } from '../../../learn/web/webviewRegistry'
import { isElectron, native } from '../../../lib/native'
import { requestStructFocus } from './structFocusStore'
import { t } from '../../../i18n'

export interface WebNodeDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  onToast: (msg: string) => void
  /** Open the node-universe overlay (focus is handed to the overlay itself via structFocusStore). */
  openOverlay: (goalId: string) => void
}

export function useWebNodeFromTab({ getLatest, set, onToast, openOverlay }: WebNodeDeps) {
  /**
   * Ask the alive guest for four things to write onto the card: title, site logo, a body segment
   * (offline fallback) and a page snapshot (card face). Write nothing if content did not change,
   * to avoid persisting for nothing.
   *
   * Why ask for title and logo ourselves when creating the card: WebPage writes back only when the
   * event arrives, and when the user clicks this the page has long loaded — `page-title-updated` /
   * `page-favicon-updated` will not fire again, so the card would only carry the creation-fallback
   * domain, with no icon before the title. Snapshot and body are the same.
   */
  const captureNow = useCallback(
    (tabId: string, nodeId: string) => {
      const wv = webviewOf(tabId)
      if (!wv) return
      const write = (patch: {
        title?: string
        icon?: string
        cachedContent?: string
        cachedAt?: number
        shot?: string
        shotAspect?: number
        shotAt?: number
      }) => {
        const s = getLatest()
        const rec = s.nodes[nodeId]
        if (!rec || rec.kind !== 'web') return
        // NodeRecord's union is not discriminative (kind and data sit in two places); take data here as web.
        const web = (rec as NodeRecord<'web'>).data
        // Write only what actually changed: do not overwrite the user's own name, and do not persist the same content again for nothing.
        const next = { ...patch }
        if (next.title !== undefined) {
          if (web.titleCustomized === true || !next.title.trim() || next.title === rec.title) delete next.title
        }
        if (next.icon !== undefined && next.icon === web.icon) delete next.icon
        if (next.cachedContent !== undefined && next.cachedContent === web.cachedContent) delete next.cachedContent
        if (next.shot !== undefined && next.shot === web.shot) delete next.shot
        if (next.shotAspect !== undefined && next.shotAspect === web.shotAspect) delete next.shotAspect
        if (!Object.keys(next).length) return
        const r = updateWebNode(s, nodeId, next)
        if (!('error' in r)) set(r.store)
      }
      // 1. Identity: title + site logo.
      try {
        void wv
          .executeJavaScript(buildPageIdentityScript())
          .then((raw) => {
            const id = raw as { title?: unknown; icon?: unknown } | undefined
            const title = typeof id?.title === 'string' ? id.title.trim() : ''
            const iconUrl = typeof id?.icon === 'string' ? id.icon.trim() : ''
            if (title) write({ title })
            if (iconUrl) {
              void grabIcon(iconUrl, (u) => native().web.fetchBinary(u)).then((icon) => {
                if (icon) write({ icon })
              })
            }
          })
          .catch(() => {})
      } catch {
        // Guest already gone (just closed / crashed): leave title and logo to the events on next load.
      }
      // 2. Body snapshot.
      try {
        void wv
          .executeJavaScript(buildWebSnapshotScript())
          .then((res) => {
            const text = typeof res === 'string' ? res.trim() : ''
            if (text) write({ cachedContent: text, cachedAt: Date.now() })
          })
          .catch(() => {})
      } catch {
        // Guest already gone: do not write; fill on the next successful load.
      }
      // 3. Page snapshot.
      try {
        const wcId = typeof wv.getWebContentsId === 'function' ? wv.getWebContentsId() : 0
        if (wcId) {
          void grabPageShot(() => native().web.capture(wcId)).then((shot) => {
            if (shot) write({ shot: shot.dataUrl, shotAspect: shot.aspect, shotAt: Date.now() })
          })
        }
      } catch {
        // Same as above: if the capture fails, let it go; it is filled when this page opens.
      }
    },
    [getLatest, set],
  )

  const make = useCallback(
    (
      tab: LearnTab,
      title: string,
      opts?: { quiet?: boolean },
    ): { nodeId: string; goalId: string; node: NodeRecord<'web'> } | null => {
      if (tab.ref.kind !== 'web') return null
      const before = getLatest()
      /*
       * Prefer the page's own title (`getTitle` is the webview's sync read): the caller's computed
       * one is the fallback used when the page title is unknown (domain), and the card face should
       * show the web title. Fall back only when unreadable (guest not attached / not loaded yet);
       * captureNow fills again afterward.
       */
      let liveTitle = ''
      try {
        liveTitle = webviewOf(tab.id)?.getTitle()?.trim() ?? ''
      } catch {
        // Guest already gone: use the fallback.
      }
      const r = makeWebNode(before, { tab: { id: tab.id, ref: tab.ref }, title: liveTitle || title })
      if (!r.ok) {
        onToast(t(r.error))
        return null
      }
      // If nothing changed (the page already a node), do not write the store: avoid persisting for nothing.
      if (r.store !== before) set(r.store)
      captureNow(tab.id, r.nodeId)
      const name = r.store.nodes[r.nodeId]?.title ?? title
      onToast(r.created ? t('Added "{0}" to the node universe', name) : t('This page already is the node "{0}"', name))
      // quiet: entered through the 'create node before binding' gate. The user is about to select on this page; do not grab the overlay open.
      if (!opts?.quiet) openOverlay(r.goalId)
      requestStructFocus(r.goalId, r.nodeId)
      return { nodeId: r.nodeId, goalId: r.goalId, node: r.store.nodes[r.nodeId] as NodeRecord<'web'> }
    },
    [getLatest, set, onToast, openOverlay, captureNow],
  )

  /*
   * The page's own context menu also has 'generate node' (the menu is drawn in the guest page itself,
   * see electron/app/webSession/guestMenu): the action carries only the wcId back; here the tab is
   * reverse-looked-up and the card is created, via the same make as the tab context menu — cards from
   * both entries are identical.
   */
  useEffect(() => {
    if (!isElectron()) return
    return native().browser.onPageMakeNode((wcId) => {
      const tabId = tabIdByWcId(wcId)
      if (!tabId) return
      const store = getLatest()
      const tab = findTab(store.docArea, tabId)
      if (!tab) return
      make(tab, tabTitle(tab.ref, (id) => store.nodes[id]?.title, undefined, undefined, (gid) => store.goals.find((g) => g.id === gid)?.title))
    })
  }, [getLatest, make])

  return make
}

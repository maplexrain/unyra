import { useMemo, useState, useEffect, useRef, useSyncExternalStore } from 'react'
import type { WebviewTag } from 'electron'
import { Loader2 } from 'lucide-react'
import type { LearnTab, TabRef, WebTabMeta, Annotation } from '../../../learn/types'
import type { NodeRecord } from '../../../learn/v4/types'
import { buildApplyPureModeScript } from '../../../learn/web/guestPureMode'
import { buildInspectElementPickerScript } from '../../../learn/web/guestInspectPicker'
import { t } from '../../../i18n'
import { webviewOf } from '../../../learn/web/webviewRegistry'
import {
  embeddedWebPagesSnapshot,
  subscribeEmbeddedWebPages,
} from '../../../learn/web/embeddedWebPages'
import WebToolbar from './WebAddressBar'
import WebPage, { type BoundWebNode, type WebNodeAutoPatch } from './WebPage'
import { useGuestInputBridge } from './useGuestInputBridge'
import { newSwipeTrack, swipeSteps } from './guestSwipe'
import { stepTab } from '../../../learn/tabs'
import { useWebTranslate } from './useWebTranslate'
import { setWebTranslatePrefs, useWebTranslatePrefs } from '../../../lib/webTranslatePrefs'

/** web tab: the ref is always the web branch (caller filtered by kind) */
export type WebTab = LearnTab & { ref: Extract<TabRef, { kind: 'web' }> }

/**
 * The built-in browser's tab layer (guest is <webview>, main-process side see
 * electron/app/webSession).
 *
 * Why a whole layer rather than hanging in the tab-switch branch: the web page's
 * **session state** (scroll, SPA, forward/back history) lives in the guest renderer
 * process; once the element unmounts it is gone. So this layer stays mounted on the
 * slot content area like a resident preview: switching to a document hides the
 * whole layer via visibility (guest keeps running, audio keeps playing, same as a
 * browser background tab), and switching back appears in place.
 *
 * src is taken only **at mount** (frozen by useState); afterward all navigation goes
 * through loadURL or the page's own link clicks — the src attribute never changes on
 * React re-render: changing it would mean 're-navigation', clearing the page's form
 * and scroll (the moment did-navigate writes back ref.url collides with this).
 *
 * The start page (ref.url === '') does not mount a webview, only a prompt;
 * address-bar Enter commits the address into ref, WebPage's key changes from
 * `id:new` to `id`, remounting, and the real src is taken then.
 *
 * Split structure: address bar toolbar see WebAddressBar, single-page webview host
 * see WebPage, translation and dynamic listening see useWebTranslate, guest pointer
 * event bridge see useGuestInputBridge.
 */

interface Props {
  tabs: WebTab[]
  activeId: string | null
  /** Tab id → live meta (title/icon/loading state, see WebTabMeta); a not-yet-loaded tab misses one */
  meta: Record<string, WebTabMeta>
  /** This slot's current tab is not web: hide the whole layer (but keep the guest process) */
  hidden: boolean
  onMeta: (tabId: string, patch: Partial<WebTabMeta>) => void
  /** Write the current address back into the tab (on main-frame navigation, restarting returns to the page where you left off) */
  onCommitUrl: (tabId: string, url: string) => void
  /** Whether the current address is favorited (address-bar star on/off, see learn/favorites); omit to hide this button */
  favoriteOf?: (url: string) => boolean
  /** Star click: favorite / unfavorite the current address; extra is this page's live title and site icon (recorded into the favorite together) */
  onToggleFavoriteUrl?: (url: string, extra?: { title?: string; icon?: string }) => void
  fileNodes?: NodeRecord<'file'>[]
  /** Web card (`kind:'web'`): like file cards it can hang behind this tab, fields use the same self-contained convention */
  webNodes?: NodeRecord<'web'>[]
  /** Backfill knowledge-base annotations by node (node data stores only the id) */
  annotationsOf?: (nodeId: string) => Annotation[]
  /**
   * Write back what the page itself grew into the node (title / logo / screenshot /
   * body snapshot / clean-reading config). Local file cards and web cards both go
   * through this one mouth; each write entry splits by kind (see GroupBody).
   */
  onAutoCache?: (node: BoundWebNode, patch: WebNodeAutoPatch) => void
  pendingJumpsRef?: { current: Map<string, string> }
  /** 'Create node first' entry for an unbound web tab: the annotation gate creates the card in the same action and returns the node */
  onEnsureNode?: (tab: WebTab) => Promise<{ nodeId: string } | null>
  /**
   * Light up a web tab: the 'hold right button and drag horizontally' in web content
   * uses it to switch tabs (detection see ./guestSwipe). Omit to simply not respond
   * to this gesture — the mouse event still bubbles to the host as usual.
   */
  onActivateTab?: (tabId: string) => void
}

export default function WebTabLayer({
  tabs,
  activeId,
  meta,
  hidden,
  onMeta,
  onCommitUrl,
  favoriteOf,
  onToggleFavoriteUrl,
  fileNodes,
  webNodes,
  annotationsOf,
  onAutoCache,
  pendingJumpsRef,
  onActivateTab,
  onEnsureNode,
}: Props) {
  // Cold-tab virtualization: keep at most the 4 most recently active **user** web tabs alive; agent browser tabs are exempt —
  // they are read/written in the background by browser.* and must stay mounted when switched away / side pane collapsed, otherwise the guest gets no
  // rendered layout and styles (element size and CSS computed values all become 0 / empty). Keepalive count has no cap,
  // but the exemption applies only to the owner=agent batch; ordinary user tabs still cap at 4.
  const [mountedIds, setMountedIds] = useState<string[]>(() => (activeId ? [activeId] : []))

  useEffect(() => {
    if (!activeId) return
    setMountedIds((prev) => {
      const filtered = prev.filter((id) => id !== activeId && tabs.some((t) => t.id === id))
      return [activeId, ...filtered].slice(0, 4)
    })
  }, [activeId, tabs])

  const active = tabs.find((x) => x.id === activeId) ?? null

  /*
   * Pages the agent opened are posted into the conversation as messages; the message card hosts
   * their guest (it registers the same tab id in the webview registry). Mounting a second guest
   * here would silently steal the registry entry and leave the visible card frozen, so the
   * document area skips them while a card is showing the page.
   */
  const embeddedPages = useSyncExternalStore(subscribeEmbeddedWebPages, embeddedWebPagesSnapshot)
  const embeddedTabIds = useMemo(() => {
    const set = new Set<string>()
    for (const page of embeddedPages) if (page.tabId) set.add(page.tabId)
    return set
  }, [embeddedPages])
  /**
   * Tab → the card behind it: `fileNodeId` is 'this tab is the page of the node',
   * `cacheNodeId` is 'also write the body snapshot into this card' (after right-click
   * 'generate node', see learn/types's web branch). The toolbar's clean reading only
   * recognizes the former (see pureNode in WebPage); activeFileNode here keeps the
   * original meaning.
   */
  const activeFileNode = active?.ref.fileNodeId && fileNodes ? fileNodes.find((f) => f.id === active.ref.fileNodeId) : undefined
  /** The card behind the tab: first take fileNodeId (this tab is the node's page), then cacheNodeId (the card written alongside for cache) */
  const boundOf = (tab: WebTab): BoundWebNode | undefined => {
    const id = tab.ref.fileNodeId ?? tab.ref.cacheNodeId
    if (!id) return undefined
    const node = fileNodes?.find((f) => f.id === id) ?? webNodes?.find((w) => w.id === id)
    if (!node) return undefined
    return { ...node, annotations: annotationsOf?.(node.id) ?? [] } as BoundWebNode
  }
  const activePureMode = activeFileNode ? (activeFileNode.data.pureMode !== false) : (active ? (meta[active.id]?.pureMode ?? false) : false)
  const activeDomFilter = activeFileNode?.data.domFilter ?? (active ? (meta[active.id]?.domFilter ?? '') : '')
  const activeWhitelist = useMemo(() => {
    if (activeFileNode?.data.whitelist && activeFileNode.data.whitelist.length > 0) return activeFileNode.data.whitelist
    if (active && meta[active.id]?.whitelist && meta[active.id]!.whitelist!.length > 0) return meta[active.id]!.whitelist!
    return activeDomFilter ? [activeDomFilter] : []
  }, [activeFileNode?.data.whitelist, active, meta, activeDomFilter])
  const activeBlacklist = useMemo(() => {
    if (activeFileNode?.data.blacklist) return activeFileNode.data.blacklist
    if (active && meta[active.id]?.blacklist) return meta[active.id]!.blacklist!
    return []
  }, [activeFileNode?.data.blacklist, active, meta])

  const handleTogglePure = () => {
    if (!active) return
    const next = !activePureMode
    if (active.ref.fileNodeId && activeFileNode && onAutoCache) {
      onAutoCache(activeFileNode, { pureMode: next })
    }
    onMeta(active.id, { pureMode: next })
    withActive((wv) => wv.executeJavaScript(buildApplyPureModeScript({ whitelist: activeWhitelist, blacklist: activeBlacklist }, next)))
  }

  const handleUpdateFilterConfig = (nextWhitelist: string[], nextBlacklist: string[]) => {
    if (!active) return
    const patch = {
      whitelist: nextWhitelist,
      blacklist: nextBlacklist,
      domFilter: nextWhitelist.join(', '),
      pureMode: true,
    }
    if (active.ref.fileNodeId && activeFileNode && onAutoCache) {
      onAutoCache(activeFileNode, patch)
    }
    onMeta(active.id, patch)
    withActive((wv) => wv.executeJavaScript(buildApplyPureModeScript({ whitelist: nextWhitelist, blacklist: nextBlacklist }, true)))
  }

  const handleInspectPick = (pickMode: 'whitelist' | 'blacklist' = 'whitelist') => {
    withActive(async (wv) => {
      try {
        const res = (await wv.executeJavaScript(buildInspectElementPickerScript(pickMode))) as
          | { ok: true; selector: string; mode: 'whitelist' | 'blacklist' }
          | { ok: false; cancelled?: boolean }
          | undefined
        if (res && res.ok && typeof res.selector === 'string' && res.selector.trim()) {
          const sel = res.selector.trim()
          if (pickMode === 'blacklist') {
            const next = activeBlacklist.includes(sel) ? activeBlacklist : [...activeBlacklist, sel]
            handleUpdateFilterConfig(activeWhitelist, next)
            showToast(t('Added element to blacklist: {0}', sel))
          } else {
            const next = activeWhitelist.includes(sel) ? activeWhitelist : [...activeWhitelist, sel]
            handleUpdateFilterConfig(next, activeBlacklist)
            showToast(t('Added element to whitelist: {0}', sel))
          }
        }
      } catch (e) {
        console.warn('[web] Element pick failed:', e)
      }
    })
  }
  // The webview element goes through the module-level registry (learn/web/webviewRegistry): browser.*'s host implementation
  // also takes the element from there; both layers see the same copy, no need to maintain their own
  const withActive = (fn: (wv: WebviewTag) => void): void => {
    const wv = active ? webviewOf(active.id) : undefined
    if (wv) fn(wv)
  }

  // Translation / dynamic listening (whole-page translation, word selection, contrast toggle, toast), see useWebTranslate
  const {
    translatingTabId,
    pageProgress,
    transToast,
    observingTabIds,
    showToast,
    handleDomMutation,
    handlePageTranslate,
    handleToggleTranslate,
    handleClearTranslate,
    handleToggleObserver,
    resetObserving,
  } = useWebTranslate({ tabs, active })
  const translatePrefs = useWebTranslatePrefs()
  const autoSeenRef = useRef(new Set<string>())
  const autoReadyRef = useRef<(tabId: string, url: string) => void>(() => {})
  useEffect(() => {
    autoReadyRef.current = (tabId, url) => {
      if (!translatePrefs.auto || !/^https?:/i.test(url)) return
      // The agent's own browsing tab does not auto-translate: the body is the data source the tool reads/writes and must not be replaced by the translation.
      if (tabs.some((tab) => tab.id === tabId && tab.ref.owner === 'agent')) return
      const key = tabId + '|' + url
      if (autoSeenRef.current.has(key)) return
      autoSeenRef.current.add(key)
      // Already manually translated / currently monitored tabs do not re-run automatically; a failed state allows this load to retry.
      const progress = pageProgress[tabId]
      if (progress && progress.phase !== 'error') return
      if (observingTabIds.has(tabId)) return
      // Auto-trigger prefers AI; when AI is unconfigured or network fails, useWebTranslate falls back to instant translation.
      void handlePageTranslate(tabId, 'ai', { silent: true, fallback: 'fast' })
    }
  }, [translatePrefs.auto, tabs, pageProgress, observingTabIds, handlePageTranslate])
  const resetObservingAndAuto = (tid: string) => {
    for (const key of autoSeenRef.current) {
      if (key.startsWith(tid + '|')) autoSeenRef.current.delete(key)
    }
    resetObserving(tid)
  }
  // Guest pointer event bridge (guestPreload reports → main process forwards → synthetic PointerEvent), see useGuestInputBridge;
  // the same event stream feeds the 'right-button horizontal swipe to switch tabs' ledger directly here (see guestSwipe)
  const swipeRef = useRef(newSwipeTrack())
  const swipeTargets = useRef({ tabs, activeId, onActivateTab })
  // Writing ref happens in the effect (not during render): gesture callbacks always read the latest rendered copy
  useEffect(() => {
    swipeTargets.current = { tabs, activeId, onActivateTab }
  })
  useGuestInputBridge((p) => {
    const steps = swipeSteps(swipeRef.current, p)
    if (!steps) return
    const { tabs: list, activeId: from, onActivateTab: activate } = swipeTargets.current
    if (!activate || list.length < 2) return
    // One gesture may cover several steps (dragged far): walk continuously from the current tab along the bar to the position, then light up in one go
    let target: string | null = from
    for (let i = 0; i < Math.abs(steps); i++) {
      const next = stepTab(list, target, steps > 0 ? 1 : -1)
      if (!next) return
      target = next
    }
    if (target && target !== from) activate(target)
  })

  return (
    <div
      data-doc-right=""
      className="flex flex-col bg-card"
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 10,
        visibility: hidden ? 'hidden' : 'visible',
        pointerEvents: hidden ? 'none' : 'auto',
      }}
    >
      {active && (
        <WebToolbar
          tab={active}
          m={meta[active.id]}
          onBack={() => withActive((wv) => wv.goBack())}
          onForward={() => withActive((wv) => wv.goForward())}
          onReload={() => withActive((wv) => wv.reload())}
          onStop={() => withActive((wv) => wv.stop())}
          onAddress={(url) => {
            if (!active.ref.url) onCommitUrl(active.id, url)
            else withActive((wv) => wv.loadURL(url))
          }}
          favorited={favoriteOf ? favoriteOf(meta[active.id]?.url ?? active.ref.url) : false}
          onToggleFavorite={() => {
            const url = meta[active.id]?.url ?? active.ref.url
            if (url && onToggleFavoriteUrl) {
              onToggleFavoriteUrl(url, { title: meta[active.id]?.title, icon: meta[active.id]?.favicon })
            }
          }}
          translating={translatingTabId === active.id}
          isObserving={observingTabIds.has(active.id)}
          onTranslatePage={(engine) => void handlePageTranslate(active.id, engine)}
          onToggleTranslate={() => void handleToggleTranslate(active.id)}
          onClearTranslate={() => void handleClearTranslate(active.id)}
          onToggleObserver={() => void handleToggleObserver(active.id)}
          pureMode={activePureMode}
          domFilter={activeDomFilter}
          whitelist={activeWhitelist}
          blacklist={activeBlacklist}
          onTogglePureMode={handleTogglePure}
          onUpdateFilterConfig={handleUpdateFilterConfig}
          onInspectPick={handleInspectPick}
        />
      )}
      <div className="relative min-h-0 flex-1">
        {tabs.map((tab) => {
          if (embeddedTabIds.has(tab.id)) return null
          const isMounted =
            tab.ref.owner === 'agent' || tab.id === activeId || mountedIds.includes(tab.id)
          if (!isMounted) return null
          return (
            <WebPage
              key={tab.id + (tab.ref.url ? '' : ':new')}
              tab={tab}
              active={!hidden && tab.id === activeId}
              m={meta[tab.id]}
              onMeta={onMeta}
              onCommitUrl={onCommitUrl}
              boundNode={boundOf(tab)}
              onAutoCache={onAutoCache}
              onEnsureNode={onEnsureNode ? () => onEnsureNode(tab) : undefined}
              pendingJumpsRef={pendingJumpsRef}
              onDomMutation={handleDomMutation}
              onPageReady={(id, url) => autoReadyRef.current(id, url)}
              onNavigateReset={resetObservingAndAuto}
              translation={{
                progress: pageProgress[tab.id] ?? null,
                isObserving: observingTabIds.has(tab.id),
                autoEnabled: translatePrefs.auto,
                onToggleAuto: () => setWebTranslatePrefs({ auto: !translatePrefs.auto }),
                onTranslate: (engine) => void handlePageTranslate(tab.id, engine),
                onClear: () => void handleClearTranslate(tab.id),
              }}
            />
          )
        })}
      </div>

      {transToast && (
        <div className="pointer-events-none absolute bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full border border-line-strong/60 bg-card/95 px-4 py-1.5 text-[12px] font-medium text-ink shadow-[0_8px_20px_rgba(0,0,0,0.12)] backdrop-blur">
          {translatingTabId && <Loader2 size={13} className="animate-spin text-seal" />}
          <span>{transToast}</span>
        </div>
      )}
    </div>
  )
}

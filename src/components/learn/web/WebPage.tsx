/**
 * One web tab (extracted from the 'one web tab' section of WebTabLayer):
 * a permanently mounted <webview> host — src is read only once at mount (see the WebTabLayer
 * file header); did-* / page-* event bridges write back load state, address, title, and icon into
 * the tab's live info, and register the element in the module-level webviewRegistry for the host
 * side (browser.* implementations etc.) to use.
 */
import { useEffect, useRef, useState } from 'react'
import type { WebviewTag } from 'electron'
import type { WebTabMeta } from '../../../learn/types'
import type { NodeRecord } from '../../../learn/v4/types'
import type { WebTab } from './WebTabLayer'
import { buildApplyPureModeScript } from '../../../learn/web/guestPureMode'
import { buildJumpToElementScript } from '../../../learn/web/guestJump'
import { buildWebSnapshotScript } from '../../../learn/web/guestSnapshot'
import { grabIcon, grabPageShot } from '../../../learn/web/webShot'
import { recordWebHistory, updateWebHistoryMeta } from '../../../learn/web/webHistory'
import { t } from '../../../i18n'
import { native } from '../../../lib/native'
import { registerWebview } from '../../../learn/web/webviewRegistry'
import {
  registerAgentWebGuest,
  unregisterAgentWebGuest,
} from '../../../learn/web/agentWebTabs'
import { agentWebPartition, isSafeAgentBrowserScope } from '../../../../shared/agentWebScope'
import BlankWebPage from './BlankWebPage'
import CachedSnapshotView from './CachedSnapshotView'
import { useWebMarks } from './useWebMarks'
import { deactivateWebTab, emitPageReady, paintScriptFor, registerWebTab, repaintPlugins, setActiveWebTab, unregisterWebTab, updateWebTab } from '../../../lib/pluginPage'
import { PluginSurfacePanels } from '../../plugins/PluginSurfacePanels'
import type { Annotation } from '../../../learn/types'
import type { WebAnnotSpec } from '../../../../shared/webMarks'
import type { WebTranslateRail } from './webTranslateProgress'

/**
 * allowpopups must be a **string**: @types/react declares it as boolean, but the React runtime for
 * non-custom unknown elements 'only warns, does not write the DOM' — the attribute never reaches
 * the element, so the webview seals off the popup channel, and target=_blank links (all Bing/Baidu
 * search results) become dead clicks.
 */
const ALLOW_POPUPS = 'true' as unknown as boolean

/** The card attached to the tab: a local-file card or a web card; annotations is the render copy filled back by the knowledge base. */
export type BoundWebNode = (NodeRecord<'file'> | NodeRecord<'web'>) & {
  annotations?: Annotation[]
}

/** Things the page grows on its own and must write back to the node (title / logo / screenshot / body snapshot). */
export interface WebNodeAutoPatch {
  title?: string
  pureMode?: boolean
  whitelist?: string[]
  blacklist?: string[]
  domFilter?: string
  cachedContent?: string
  cachedAt?: number
  icon?: string
  shot?: string
  /** Screenshot height / width: the topology card expands fully to it, no longer clipped to a fixed strip. */
  shotAspect?: number
  shotAt?: number
  /** Replace in-page annotations in one batch (same Annotation semantics as the document page, see useWebMarks). */
  annotations?: Annotation[]
}

export default function WebPage({
  tab,
  active,
  m,
  onMeta,
  onCommitUrl,
  boundNode,
  onAutoCache,
  pendingJumpsRef,
  onDomMutation,
  onNavigateReset,
  onPageReady,
  translation,
  onEnsureNode,
}: {
  tab: WebTab
  active: boolean
  m: WebTabMeta | undefined
  onMeta: (tabId: string, patch: Partial<WebTabMeta>) => void
  onCommitUrl: (tabId: string, url: string) => void
  boundNode?: BoundWebNode
  onAutoCache?: (node: BoundWebNode, patch: WebNodeAutoPatch) => void
  pendingJumpsRef?: { current: Map<string, string> }
  onDomMutation?: (tabId: string) => void
  onNavigateReset?: (tabId: string) => void
  /** After the main frame first/reloads finishes: automatic full-page translation triggers here (see WebTabLayer). */
  onPageReady?: (tabId: string, url: string) => void
  /** Live progress of the full-page translation in the left toolbar (passed down by WebTabLayer per tab). */
  translation?: WebTranslateRail
  /** The 'create node first' entry when this tab is not bound to a node (used by the mark gate). */
  onEnsureNode?: () => Promise<{ nodeId: string } | null>
}) {
  // Address at mount time, never changed afterward (see file header); the start page has no address yet.
  const [src] = useState(tab.ref.url)
  const wvRef = useRef<WebviewTag | null>(null)
  const id = tab.id
  /**
   * The 'current card' the event callbacks must read: boundNode changes with the store (a fresh copy
   * on every write-back), but the listeners are installed once at mount — so a ref follows along;
   * it must not go into the deps (that would reinstall the listeners on every store update).
   */
  const boundNodeRef = useRef(boundNode)
  useEffect(() => {
    boundNodeRef.current = boundNode
  }, [boundNode])
  /** Write-back functions likewise: GroupBody gives a fresh arrow function on every render. */
  const autoCacheRef = useRef(onAutoCache)
  useEffect(() => {
    autoCacheRef.current = onAutoCache
  }, [onAutoCache])
  /** Page-ready callback likewise: keep it out of the listener deps to avoid reinstalling did-stop-loading on every render. */
  const pageReadyRef = useRef(onPageReady)
  useEffect(() => {
    pageReadyRef.current = onPageReady
  }, [onPageReady])

  /*
   * In-page annotations (the selection-popover 'learn / annotate / mark'): the main process pushes
   * the popover click back together with the anchor; here we recognize our own guest, write into the
   * web card and draw it in place (see useWebMarks). Only web cards can hold annotations — the file
   * card's field schema has no such entry.
   */
  const webAnnotOverlay = useWebMarks({
    tabId: tab.id,
    webview: () => wvRef.current,
    node: () => boundNodeRef.current,
    patch: (node, annotations) => autoCacheRef.current?.(node, { annotations }),
    ...(onEnsureNode ? { ensureNode: onEnsureNode } : {}),
    translation,
  })
  /*
   * Plugin layer: register this tab into pluginPage (what the plugin API unyra.page can see). The
   * drawing is provided here too — the plugin supplies only 'anchor + card'; the injected script is
   * still assembled centrally by the host (shared/webMarks), sharing the same DOM wrapping logic with
   * built-in annotations, each on its own layer.
   */
  useEffect(() => {
    registerWebTab(id, {
      wcId: 0,
      url: m?.url || tab.ref.url || '',
      title: m?.title || '',
      paint: (owner: string, specs: WebAnnotSpec[]) => {
        const el = wvRef.current
        if (!el) return
        try {
          const run = el.executeJavaScript(
            paintScriptFor(owner, specs, document.documentElement.classList.contains('dark')),
          ) as Promise<unknown> | undefined
          if (run && typeof run.catch === 'function') void run.catch(() => {})
        } catch {
          // Not attached / already destroyed: wait for the dom-ready repaint.
        }
      },
    })
    return () => unregisterWebTab(id)
    // Re-register only when the tab identity changes; address/title update incrementally via updateWebTab in events.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])
  useEffect(() => {
    if (active) {
      setActiveWebTab(id)
      // Switching back to this tab: the plugin layer may have changed elsewhere meanwhile (e.g., marked learned in a floating window); catch up once.
      repaintPlugins(id)
    } else {
      deactivateWebTab(id)
    }
  }, [active, id])
  /**
   * The shared action for the three snapshot moments (after first-load render / switching away from
   * this web tab / before closing it): assembled by the main effect below (only it holds the webview
   * and wcId); the other two moments trigger it through this ref.
   */
  const shotRef = useRef<(() => void) | null>(null)
  /** Favicon address whose bytes were already fetched last time: the same image is not fetched twice (the page keeps reporting the same icon). */
  const iconSrcRef = useRef<string | null>(null)
  /**
   * This tab's session partition: ordinary web pages use the built-in browser profile; agent browser
   * tabs use their own `persist:agent-{agentId}`. An illegal scope falls to a lone orphan partition,
   * **never falling back to persist:web** — otherwise the agent's login state would leak into the
   * user's browser. The same whitelist on the main-process side is in will-attach-webview of
   * electron/app/webSession.
   */
  const partition =
    tab.ref.owner === 'agent'
      ? tab.ref.agentId && isSafeAgentBrowserScope(tab.ref.agentId)
        ? agentWebPartition(tab.ref.agentId)
        : 'persist:agent-orphan'
      : 'persist:web'

  useEffect(() => {
    const wv = wvRef.current
    if (!src || !wv) return
    const navState = (): Partial<WebTabMeta> => {
      try {
        return { canBack: wv.canGoBack(), canFwd: wv.canGoForward() }
      } catch {
        return {}
      }
    }
    /*
     * Page snapshot: capture the whole viewport, compress to low-quality JPEG and write into the web
     * card (overwriting the previous one). Only web cards need this (file cards have their own
     * thumbnail), so a wrong card type skips straight away. Background / hidden webviews can be
     * captured too (main process frames via CDP), so the switch-away and before-close captures work
     * the same way.
     */
    const takeShot = (): void => {
      const node = boundNodeRef.current
      if (!node || node.kind !== 'web') return
      const write = autoCacheRef.current
      if (!write) return
      let wcId = 0
      try {
        wcId = typeof wv.getWebContentsId === 'function' ? wv.getWebContentsId() : 0
      } catch {
        wcId = 0
      }
      if (!wcId) return
      void grabPageShot(() => native().web.capture(wcId)).then((shot) => {
        if (!shot) return
        // The tab may have swapped its card during this wait: re-check by id before writing.
        const now = boundNodeRef.current
        if (!now || now.id !== node.id) return
        autoCacheRef.current?.(now, { shot: shot.dataUrl, shotAspect: shot.aspect, shotAt: Date.now() })
      })
    }
    shotRef.current = takeShot
    const onStart = (): void => {
      onNavigateReset?.(id)
      onMeta(id, { loading: true, error: null })
    }
    const onStopLoad = (): void => {
      onMeta(id, { loading: false, ...navState() })

      // 1. Pure reading mode and DOM filtering (allow/deny lists).
      const node = boundNodeRef.current
      /*
       * Only when 'this tab is the node's own page' (ref.fileNodeId) does node data decide pure
       * reading and the allow/deny list; an ordinary tab merely writing a snapshot into some card
       * (ref.cacheNodeId) keeps its own live config — otherwise right-clicking to create a node would
       * suddenly put a filter over the page being read.
       */
      const pureNode = tab.ref.fileNodeId && node?.kind === 'file' ? node : undefined
      const pureEnabled = pureNode ? (pureNode.data.pureMode !== false) : (m?.pureMode ?? false)
      const whitelist = pureNode?.data.whitelist ?? m?.whitelist ?? (pureNode?.data.domFilter ? [pureNode.data.domFilter] : (m?.domFilter ? [m.domFilter] : []))
      const blacklist = pureNode?.data.blacklist ?? m?.blacklist ?? []
      if (pureEnabled) {
        void wv.executeJavaScript(buildApplyPureModeScript({ whitelist, blacklist }, true))
      }

      /*
       * 2. Auto-cache web content to the node (self-sufficient: the passage stays readable offline /
       * when the site dies). Only write the **changed** copy: writing the same body on every load
       * just forces the whole store to persist for nothing.
       */
      if (node && onAutoCache) {
        void wv.executeJavaScript(buildWebSnapshotScript()).then((res) => {
          const text = typeof res === 'string' ? res.trim() : ''
          if (!text || text === boundNodeRef.current?.data.cachedContent) return
          autoCacheRef.current?.(node, { cachedContent: text, cachedAt: Date.now() })
        }).catch(() => {})
      }

      // 3. After first render (and every reload): leave a snapshot of this screen.
      takeShot()

      // 3.5 Plugin-layer repaint: built-in annotations attach their own dom-ready via useWebMarks; the plugin layer is patched here.
      try {
        repaintPlugins(id)
      } catch {
        // Injection failure does not affect the page itself.
      }
      // 3.6 Then tell the plugin 'this page is ready to draw': the in-memory layer does not survive a restart, so the plugin must fill back by the word list.
      emitPageReady(id)

      // 3.7 Automatic full-page translation: report main-frame load completion once; dedup / silence / AI fallback are decided above.
      let readyUrl = ''
      try {
        readyUrl = wv.getURL()
      } catch {
        readyUrl = ''
      }
      pageReadyRef.current?.(id, readyUrl)

      // 4. Hyperlink element-selector navigation.
      const pendingSel = pendingJumpsRef?.current?.get(id)
      if (pendingSel && pendingJumpsRef?.current) {
        pendingJumpsRef.current.delete(id)
        void wv.executeJavaScript(buildJumpToElementScript(pendingSel))
      }
    }
    const onNavigate = (e: Event): void => {
      onNavigateReset?.(id)
      const url = (e as unknown as { url?: string }).url ?? ''
      onMeta(id, { url, loading: false, error: null, ...navState() })
      updateWebTab(id, { url })
      // Main-frame address written back to the tab (restart returns to the page left behind); in-page navigation (hash) updates only live info.
      if (/^https?:/i.test(url)) {
        onCommitUrl(id, url)
        recordWebHistory(url)
      }
    }
    const onNavigateInPage = (e: Event): void => {
      const url = (e as unknown as { url?: string }).url
      onMeta(id, { ...(url ? { url } : {}), ...navState() })
      if (url) updateWebTab(id, { url })
    }
    const onTitle = (e: Event): void => {
      const title = (e as unknown as { title?: string }).title
      if (title) {
        onMeta(id, { title })
        updateWebTab(id, { title })
        const currentUrl = m?.url || tab.ref.url
        if (currentUrl) updateWebHistoryMeta(currentUrl, { title })
        if (boundNode && !boundNode.data.titleCustomized) {
          autoCacheRef.current?.(boundNode, { title })
        }
      }
    }
    const onFavicon = (e: Event): void => {
      const favicon = (e as unknown as { favicons?: string[] }).favicons?.[0]
      if (favicon) {
        onMeta(id, { favicon })
        const currentUrl = m?.url || tab.ref.url
        if (currentUrl) updateWebHistoryMeta(currentUrl, { favicon })
        /*
         * The logo must land in the node (the small icon before the card title), so the bytes must be
         * fetched and stored as a data URL: storing only the address leaves a blank square offline /
         * when the site swaps the icon / when shared with someone else.
         */
        const node = boundNodeRef.current
        if (node && node.kind === 'web' && iconSrcRef.current !== favicon) {
          iconSrcRef.current = favicon
          void grabIcon(favicon, (u) => native().web.fetchBinary(u)).then((icon) => {
            if (!icon) return
            const now = boundNodeRef.current
            if (!now || now.id !== node.id) return
            autoCacheRef.current?.(now, { icon })
          })
        }
      }
    }
    const onFail = (e: Event): void => {
      const d = e as unknown as { errorCode?: number; errorDescription?: string; isMainFrame?: boolean }
      // -3 means 'interrupted' (address changed, loading stopped); a sub-frame load failure need not bother.
      if (d.errorCode === -3 || d.isMainFrame === false) return
      onMeta(id, { loading: false, error: d.errorDescription || t('This page could not be loaded') })
    }
    const onGone = (): void => onMeta(id, { loading: false, error: t('This page crashed') })
    /*
     * After the guest attaches, register the WebContents id in the agent-tab table: when the main
     * process pushes target=_blank it brings back only wcId; the render layer recognizes 'which
     * agent's which tab' from it and reconnects the new tab to the same scope. Non-agent tabs are
     * not registered (ordinary web pages have their own openWebTab path).
     */
    let guestWcId: number | null = null
    const onAttach = (): void => {
      try {
        const next = typeof wv.getWebContentsId === 'function' ? wv.getWebContentsId() : 0
        if (!next || next === guestWcId) return
        if (guestWcId) unregisterAgentWebGuest(guestWcId)
        guestWcId = next
        updateWebTab(id, { wcId: next })
        const ref = tab.ref
        if (ref.owner === 'agent' && ref.agentId) {
          registerAgentWebGuest(next, { agentId: ref.agentId, tabId: id })
        }
      } catch {
        // Not attached / already destroyed: register on the next event.
      }
    }
    const onDestroyed = (): void => {
      if (guestWcId) unregisterAgentWebGuest(guestWcId)
      guestWcId = null
    }
    // Web fullscreen (the video kind): the webview element fills the window itself.
    const onEnterFs = (): void => {
      wv.style.position = 'fixed'
      wv.style.inset = '0'
      wv.style.zIndex = '60'
      wv.style.width = '100vw'
      wv.style.height = '100vh'
    }
    const onLeaveFs = (): void => {
      wv.style.position = ''
      wv.style.inset = ''
      wv.style.zIndex = ''
      wv.style.width = '100%'
      wv.style.height = '100%'
      wv.style.display = 'flex'
    }

    // Watch dynamic DOM changes reported by the MutationObserver inside the guest page.
    const onConsole = (e: Event): void => {
      const d = e as unknown as { message?: string }
      if (typeof d?.message === 'string' && d.message.includes('__UNYRA_PAGE_MUTATION__')) {
        onDomMutation?.(id)
      }
    }

    wv.addEventListener('did-attach', onAttach)
    wv.addEventListener('destroyed', onDestroyed)
    wv.addEventListener('did-start-loading', onStart)
    wv.addEventListener('did-stop-loading', onStopLoad)
    wv.addEventListener('did-navigate', onNavigate)
    wv.addEventListener('did-navigate-in-page', onNavigateInPage)
    wv.addEventListener('page-title-updated', onTitle)
    wv.addEventListener('page-favicon-updated', onFavicon)
    wv.addEventListener('did-fail-load', onFail)
    wv.addEventListener('render-process-gone', onGone)
    wv.addEventListener('enter-html-full-screen', onEnterFs)
    wv.addEventListener('leave-html-full-screen', onLeaveFs)
    wv.addEventListener('console-message', onConsole)
    return () => {
      if (guestWcId) unregisterAgentWebGuest(guestWcId)
      wv.removeEventListener('did-attach', onAttach)
      wv.removeEventListener('destroyed', onDestroyed)
      wv.removeEventListener('did-start-loading', onStart)
      wv.removeEventListener('did-stop-loading', onStopLoad)
      wv.removeEventListener('did-navigate', onNavigate)
      wv.removeEventListener('did-navigate-in-page', onNavigateInPage)
      wv.removeEventListener('page-title-updated', onTitle)
      wv.removeEventListener('page-favicon-updated', onFavicon)
      wv.removeEventListener('did-fail-load', onFail)
      wv.removeEventListener('render-process-gone', onGone)
      wv.removeEventListener('enter-html-full-screen', onEnterFs)
      wv.removeEventListener('leave-html-full-screen', onLeaveFs)
      wv.removeEventListener('console-message', onConsole)
    }
  }, [src, id, onMeta, onCommitUrl, onDomMutation, onNavigateReset])

  /*
   * The other two snapshot moments. The tab stays permanently mounted (switching away only hides,
   * not unmounts), so 'switch away' hits reliably; 'before close' is component unmount, best-effort
   * — the webview may already be torn down first, so a missed capture is acceptable; the open-time
   * and switch-away shots are already there.
   */
  const wasActiveRef = useRef(active)
  useEffect(() => {
    if (wasActiveRef.current && !active) shotRef.current?.()
    wasActiveRef.current = active
  }, [active])
  useEffect(() => () => shotRef.current?.(), [])

  const shellStyle = {
    position: 'absolute' as const,
    inset: 0,
    visibility: active ? ('visible' as const) : ('hidden' as const),
    pointerEvents: active ? ('auto' as const) : ('none' as const),
  }

  if (!src) {
    if (!active) return null
    return (
      <div
        data-web-tab-id={id}
        data-web-owner={tab.ref.owner ?? 'user'}
        style={shellStyle}
        className="h-full w-full overflow-y-auto bg-card"
      >
        <BlankWebPage onOpenUrl={(targetUrl) => onCommitUrl(id, targetUrl)} />
      </div>
    )
  }
  return (
    <div
      data-web-tab-id={id}
      data-web-owner={tab.ref.owner ?? 'user'}
      style={shellStyle}
      className="flex"
    >
      {/* The vertical toolbar is one column of the page layout, 40px; it must not float over the web page and cover the body. */}
      {webAnnotOverlay}
      <div className="relative h-full min-h-0 min-w-0 flex-1">
        <webview
          ref={(el) => {
            wvRef.current = (el as WebviewTag | null) ?? null
            registerWebview(id, (el as WebviewTag | null) ?? null)
          }}
          src={src}
          partition={partition}
          allowpopups={ALLOW_POPUPS}
          style={{ display: 'flex', width: '100%', height: '100%' }}
        />
        {/* Plugin overlay: top-right of the tab; only render the one currently visible, so hidden tabs do not carry the same panel. */}
        {active && <PluginSurfacePanels surface="web" />}
        {m?.error &&
          (boundNode?.data.cachedContent ? (
            /*
             * If it cannot open, fall back to the cache on the node: web pages die (site offline, domain
             * expired, no network, login required), but 'what this card is about in the topology graph'
             * must not die with it — the cache travels with the node data, and shared with someone else
             * it is still this passage.
             */
            <CachedSnapshotView
              error={m.error}
              url={m.url || tab.ref.url}
              content={boundNode.data.cachedContent}
              cachedAt={boundNode.data.cachedAt}
              onRetry={() => wvRef.current?.reload()}
            />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-card/95">
              <p className="max-w-[70%] break-all text-center text-[12.5px] text-ink-soft">{m.error}</p>
              <button
                type="button"
                onClick={() => wvRef.current?.reload()}
                className="rounded-md border border-line px-3 py-1 text-[12px] text-ink transition hover:bg-line/50"
              >
                {t('Retry')}
              </button>
            </div>
          ))}
      </div>
    </div>
  )
}

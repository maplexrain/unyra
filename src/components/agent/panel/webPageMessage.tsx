/**
 * A web page an agent opened, as a **persisted message** in the channel its runtime was started from.
 *
 * Three states, one card:
 *
 * - **alive**: the message owns a mounted guest, is pinned to the bottom of the list, and the agent
 *   (or the person, see the control strip) drives it. Loading and closing both leave a screenshot
 *   behind (`shot` / `lastShot`, see webPageMessages).
 * - **dead**: the page is gone (the agent closed it, or the app restarted). The card keeps the last
 *   frame as a still, is an ordinary historical message, and cannot be revived — a fresh guest would
 *   not be the page the agent was on. Only "open in a tab" remains.
 * - **handoff**: while alive the agent may stop and ask the person to do something on the page
 *   (login, captcha, payment). The request sits under the canvas with a Continue button; the turn is
 *   held inside the tool call, never cut mid-stream.
 *
 * Same row discipline as the agent-settings message: the ordinary message row supplies avatar and
 * name, this component is only the bubble body.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowLeftRight, ExternalLink, Globe, Hand, Loader2, Maximize2, Minimize2 } from 'lucide-react'
import type { WebviewTag } from 'electron'
import type { ChannelMessage } from '../../../agent/types'
import { isElectron } from '../../../lib/native'
import { agentWebPartition } from '../../../../shared/agentWebScope'
import { registerWebview } from '../../../learn/web/webviewRegistry'
import { snapshotWebPageMessage } from '../../../learn/web/browserOps'
import {
  browserControlVersion,
  continueHandoff,
  controlOf,
  controlPending,
  requestControl,
  returnControl,
  subscribeBrowserControl,
} from '../../../learn/web/browserControl'
import { isLiveWebPage } from '../../../learn/web/webPageMessages'
import { subscribeEmbeddedWebPages, embeddedWebPagesSnapshot } from '../../../learn/web/embeddedWebPages'
import { t } from '../../../i18n'

/** Open/close transition length; shares the settings card's choreography. */
export const WEB_REVEAL_MS = 320

/** Collapsed scale of the page canvas (the 'zoom out' default). */
const SCALED = 0.45
/** Collapsed canvas height, in px: a thumbnail-sized window, not a second browser */
const SCALED_HEIGHT = 210
/** Expanded canvas height: the reading surface a delivery preview gets, minus the page header */
const EXPANDED_HEIGHT = 'min(72dvh, calc(100dvh - 180px))'

function hostOf(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}

export function WebPageMessageCard({
  message,
  onOpenExternal,
  agentBusy,
}: {
  message: ChannelMessage
  /** Reopen in the document-area tab (same page, the user's own reading pane) */
  onOpenExternal?: (url: string) => void
  /**
   * Is the agent mid-turn right now? Read at click time (not a render prop) so a takeover request
   * can be held until the reply finishes instead of cutting it off.
   */
  agentBusy?: () => boolean
}) {
  const web = message.web
  const url = web?.url ?? ''
  const [expanded, setExpanded] = useState(false)
  const [liveTitle, setLiveTitle] = useState('')
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const wvRef = useRef<WebviewTag | null>(null)
  // Re-render when the live registry or the control owner changes.
  void useSyncExternalStore(subscribeEmbeddedWebPages, embeddedWebPagesSnapshot)
  void useSyncExternalStore(subscribeBrowserControl, browserControlVersion)

  const alive = isLiveWebPage(message)
  const tabId = alive ? web?.tabId : undefined
  /*
   * A dead page can never be expanded: the expand control is gone, and leaving the canvas in
   * "reading mode" would keep the whole message column at 1000px with the composer folded away (the
   * `:has()` rules key off `data-web-page-expanded`). So the open state is *derived* — one death
   * collapses the card on the same 320ms transition — and the stale flag is cleared for the next
   * page that reuses this row.
   */
  const [wasAlive, setWasAlive] = useState(alive)
  if (wasAlive !== alive) {
    setWasAlive(alive)
    if (!alive) setExpanded(false)
  }
  const open = expanded && alive
  const owner = tabId ? controlOf(tabId) : 'agent'
  const held = tabId ? controlPending(tabId) : false
  const handoff = web?.handoff && web.handoff.status === 'pending' ? web.handoff : null
  const placeholder = web?.lastShot || web?.shot || ''

  /*
   * The guest lives here, not in a hidden document tab: the card is what the person sees, and it
   * must be the very page the agent is driving (browser.* resolves the tab id through this
   * registry). WebTabLayer skips embedded tabs for exactly this reason.
   */
  useEffect(() => {
    if (!tabId) return
    const wv = wvRef.current
    if (wv) registerWebview(tabId, wv)
    return () => registerWebview(tabId, null)
  }, [tabId])

  const partition = (() => {
    const agentId = web?.agentId
    if (!agentId) return 'persist:web'
    try {
      return agentWebPartition(agentId)
    } catch {
      return 'persist:web'
    }
  })()

  useEffect(() => {
    if (!tabId) return
    const wv = wvRef.current
    if (!wv) return
    const onTitle = (event: Event) => {
      const detail = event as unknown as { title?: string }
      if (detail.title) setLiveTitle(detail.title)
    }
    const onStart = () => {
      setLoading(true)
      setFailed(false)
    }
    const onStop = () => {
      setLoading(false)
      // Every finished load leaves a frame behind: the dead placeholder after a restart.
      void snapshotWebPageMessage(message.id, tabId, 'first')
    }
    const onFail = (event: Event) => {
      const detail = event as unknown as { errorCode?: number; isMainFrame?: boolean }
      if (detail.errorCode === -3 || detail.isMainFrame === false) return
      setLoading(false)
      setFailed(true)
    }
    wv.addEventListener('page-title-updated', onTitle)
    wv.addEventListener('did-start-loading', onStart)
    wv.addEventListener('did-stop-loading', onStop)
    wv.addEventListener('did-fail-load', onFail)
    return () => {
      wv.removeEventListener('page-title-updated', onTitle)
      wv.removeEventListener('did-start-loading', onStart)
      wv.removeEventListener('did-stop-loading', onStop)
      wv.removeEventListener('did-fail-load', onFail)
    }
  }, [tabId, message.id, url])

  const heading = liveTitle.trim() || web?.title?.trim() || hostOf(url)
  /** Only the person holding the page may touch it: an agent-driven page is read-only here. */
  const canInteract = open && owner === 'user'

  return (
    <div
      data-web-page-bubble={url}
      data-web-page-expanded={open ? 'true' : 'false'}
      data-web-page-alive={alive ? 'true' : 'false'}
      className="w-full overflow-hidden rounded-lg border border-line/60 bg-card/70"
    >
      {alive && tabId ? (
        <div
          data-web-page-control={owner}
          className="flex min-w-0 items-center gap-1.5 border-b border-line/40 bg-line/15 px-2.5 py-1 text-[10.5px]"
        >
          <ArrowLeftRight size={11} className="shrink-0 text-ink-faint" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-ink-soft">
            {owner === 'user'
              ? t('You control this page — the agent is paused here')
              : held
                ? t('Takeover requested — waiting for the current reply to finish')
                : handoff
                  ? t('Waiting for you — the agent is parked until you continue')
                  : t('The agent controls this page')}
          </span>
          {handoff ? null : owner === 'user' ? (
            <button
              type="button"
              data-web-page-return
              onClick={() => returnControl(tabId)}
              className="shrink-0 cursor-pointer rounded-md border border-line px-2 py-0.5 text-[10.5px] text-ink transition hover:bg-line/50"
            >
              {t('Return control')}
            </button>
          ) : (
            <button
              type="button"
              data-web-page-take
              onClick={() =>
                requestControl(tabId, {
                  ...(web?.conversationId ? { conversationId: web.conversationId } : {}),
                  ...(web?.role ? { role: web.role } : {}),
                  ...(web?.goalId ? { goalId: web.goalId } : {}),
                  url,
                  title: heading,
                  agentBusy: agentBusy?.() ?? false,
                })
              }
              className="shrink-0 cursor-pointer rounded-md border border-line px-2 py-0.5 text-[10.5px] text-ink transition hover:bg-line/50"
            >
              {held ? <Loader2 size={10} className="inline animate-spin" aria-hidden="true" /> : null}
              {held ? t('Waiting…') : t('Take control')}
            </button>
          )}
        </div>
      ) : null}

      <div className="flex min-w-0 items-center gap-1.5 px-2.5 pt-2 text-[11px]">
        <Globe size={12} className="shrink-0 text-ink-faint" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate font-medium text-ink-strong" title={heading}>
          {heading}
        </span>
        {alive ? null : <span className="shrink-0 text-[10px] text-ink-faint">{t('Closed')}</span>}
        {loading && alive && !failed ? (
          <span className="shrink-0 text-[10px] text-ink-faint">{t('Loading…')}</span>
        ) : null}
        {onOpenExternal ? (
          <button
            type="button"
            data-web-page-open-tab
            onClick={() => onOpenExternal(url)}
            title={t('Open in a tab')}
            aria-label={t('Open in a tab')}
            className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-ink-faint transition hover:bg-line/50 hover:text-ink"
          >
            <ExternalLink size={12} aria-hidden="true" />
          </button>
        ) : null}
        {alive ? (
          <button
            type="button"
            data-web-page-expand
            onClick={() => setExpanded((value) => !value)}
            title={expanded ? t('Collapse') : t('Expand')}
            aria-label={expanded ? t('Collapse') : t('Expand')}
            className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-ink-faint transition hover:bg-line/50 hover:text-ink"
          >
            {expanded ? <Minimize2 size={12} aria-hidden="true" /> : <Maximize2 size={12} aria-hidden="true" />}
          </button>
        ) : null}
      </div>

      <div
        data-web-page-canvas
        className="relative mt-1.5 overflow-hidden bg-white"
        style={{
          height: open ? EXPANDED_HEIGHT : SCALED_HEIGHT,
          transition: `height ${WEB_REVEAL_MS}ms cubic-bezier(0.22, 0.8, 0.3, 1)`,
        }}
      >
        {alive && tabId ? (
          <div
            className="origin-top-left"
            style={{
              width: open ? '100%' : `${100 / SCALED}%`,
              height: open ? '100%' : `${100 / SCALED}%`,
              transform: open ? 'none' : `scale(${SCALED})`,
              transformOrigin: 'top left',
              transition: `transform ${WEB_REVEAL_MS}ms cubic-bezier(0.22, 0.8, 0.3, 1)`,
              // Scaled-down view must not swallow the chat's wheel; a page the agent drives stays read-only.
              pointerEvents: canInteract ? 'auto' : 'none',
            }}
          >
            {isElectron() ? (
              <webview
                ref={(el) => {
                  const node = (el as WebviewTag | null) ?? null
                  wvRef.current = node
                  if (tabId) registerWebview(tabId, node)
                }}
                src={url}
                partition={partition}
                aria-label={heading}
                style={{ display: 'flex', width: '100%', height: '100%' }}
              />
            ) : (
              <div className="flex h-full items-center justify-center px-4 text-center text-[11px] text-ink-faint">
                {url}
              </div>
            )}
          </div>
        ) : placeholder ? (
          <img
            src={placeholder}
            alt={heading}
            data-web-page-shot
            className="h-full w-full object-cover object-top opacity-90"
            draggable={false}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-1 px-4 text-center text-[11px] text-ink-faint">
            <Globe size={16} aria-hidden="true" />
            <span className="break-all">{url}</span>
          </div>
        )}
        {!alive && placeholder ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/55 to-transparent px-2.5 pb-1.5 pt-6 text-[10.5px] text-white/90">
            {t('This page is closed; only the last screenshot is kept.')}
          </div>
        ) : null}
        {failed ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-card/95 px-4">
            <p className="break-all text-center text-[11.5px] leading-relaxed text-ink-soft">
              {t('This page could not be loaded')}
            </p>
            <button
              type="button"
              onClick={() => {
                try {
                  ;(wvRef.current as unknown as { reload?: () => void } | null)?.reload?.()
                } catch {
                  // Detached guest: nothing to reload.
                }
              }}
              className="cursor-pointer rounded-md border border-line px-2.5 py-0.5 text-[11px] text-ink transition hover:bg-line/50"
            >
              {t('Retry')}
            </button>
          </div>
        ) : null}
        {alive && !open ? (
          <button
            type="button"
            aria-label={t('Expand')}
            onClick={() => setExpanded(true)}
            className="absolute inset-0 cursor-zoom-in bg-transparent"
          />
        ) : null}
      </div>

      {handoff ? (
        <div data-web-page-handoff className="border-t border-line/50 bg-line/10 px-2.5 py-2">
          <p className="flex items-center gap-1.5 text-[11.5px] font-medium text-ink-strong">
            <Hand size={12} aria-hidden="true" />
            <span className="min-w-0 truncate">{handoff.title}</span>
          </p>
          <p className="mt-1 whitespace-pre-wrap text-[11.5px] leading-relaxed text-ink-soft">{handoff.description}</p>
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              data-web-page-continue
              onClick={() => continueHandoff(message.id)}
              className="cursor-pointer rounded-md border border-line bg-card px-2.5 py-1 text-[11.5px] font-medium text-ink transition hover:bg-line/50"
            >
              {t('Continue')}
            </button>
            <span className="text-[10.5px] text-ink-faint">{t('The agent is parked; Continue (or sending a message) resumes it.')}</span>
          </div>
        </div>
      ) : null}
    </div>
  )
}
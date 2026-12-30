/**
 * One browser card for **all live pages** an agent has open in this channel.
 *
 * The log still stores one message per page (that is what handoff, control and screenshots are
 * attached to); the list folds them into this render-only envelope so five open pages read as one
 * card with five tabs instead of five nearly identical 281px canvases. Tabs are embedded: each pane
 * stays mounted while another is active, so switching never reloads the page and the running guest
 * is still the one `browser.*` drives.
 *
 * The envelope id is stable per agent + channel (`webTabsMessageIdOf`), so 1 → 2 tabs does not
 * remount the pane that was already there. When a page closes it leaves the group (the group is
 * rebuilt from live pages only) and its persisted message becomes an ordinary historical card.
 */
import { useEffect, useRef, useState } from 'react'
import { ExternalLink, Globe, Maximize2, Minimize2 } from 'lucide-react'
import type { ChannelMessage } from '../../../agent/types'
import { centerMessageRow } from './messageFocus'
import { WEB_REVEAL_MS, WebPageMessageCard } from './webPageMessage'
import { t } from '../../../i18n'

function hostOf(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}

export function WebPageTabsMessageCard({
  message,
  onOpenExternal,
  agentBusy,
}: {
  message: ChannelMessage
  onOpenExternal?: (url: string, tabId?: string) => void
  agentBusy?: () => boolean
}) {
  const tabs = message.webTabs ?? []
  const many = tabs.length > 1
  const tabIds = tabs.map((tab) => tab.messageId)
  const [expanded, setExpanded] = useState(false)
  const [activeId, setActiveId] = useState(() => tabIds[0] ?? '')
  const [titles, setTitles] = useState<Record<string, string>>({})
  const rootRef = useRef<HTMLDivElement | null>(null)
  const tabScrollRef = useRef<HTMLDivElement | null>(null)
  /** Tab ids from the previous render, used to switch to a tab that was just opened. */
  const previousIds = useRef<string[]>(tabIds)

  useEffect(() => {
    const before = previousIds.current
    previousIds.current = tabIds
    if (!tabIds.length) return
    if (!tabIds.includes(activeId)) {
      // The active page closed: fall back to the last surviving tab, not the first, so a burst of
      // closes keeps the reader near where they were.
      setActiveId(tabIds[tabIds.length - 1])
      return
    }
    const opened = tabIds.filter((id) => !before.includes(id))
    if (opened.length) setActiveId(opened[opened.length - 1])
  }, [tabIds.join('|'), activeId])

  useEffect(() => {
    if (!expanded) return
    const run = () => {
      const box = rootRef.current?.closest<HTMLElement>('[data-message-scroll]') ?? null
      centerMessageRow(box, rootRef.current)
    }
    const first = requestAnimationFrame(run)
    const settled = window.setTimeout(run, WEB_REVEAL_MS + 40)
    const afterWidth = window.setTimeout(run, WEB_REVEAL_MS + 380)
    return () => {
      cancelAnimationFrame(first)
      window.clearTimeout(settled)
      window.clearTimeout(afterWidth)
    }
  }, [expanded])

  /* One outside press folds the whole tabbed card back to the message column. */
  useEffect(() => {
    if (!expanded) return
    const onPointerDown = (event: PointerEvent) => {
      const root = rootRef.current
      if (!root) return
      const target = event.target
      if (target instanceof Node && root.contains(target)) return
      setExpanded(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [expanded])

  /* No horizontal scrollbar: a vertical wheel over the strip scrolls the tabs sideways. */
  useEffect(() => {
    const el = tabScrollRef.current
    if (!el) return
    const onWheel = (event: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
      event.preventDefault()
      el.scrollLeft += event.deltaY
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [many])

  if (!tabs.length) return null
  const active = tabs.find((tab) => tab.messageId === activeId) ?? tabs[tabs.length - 1]

  const titleOf = (messageId: string, url: string, title?: string) =>
    titles[messageId]?.trim() || title?.trim() || hostOf(url)

  return (
    <div
      ref={rootRef}
      data-web-page-tabs={tabs.length}
      data-web-page-alive="true"
      data-web-page-bubble={active.page.url}
      data-web-page-expanded={expanded ? 'true' : 'false'}
      className={
        many
          ? 'relative w-full overflow-hidden rounded-lg border border-line/60 bg-card/70'
          : 'w-full'
      }
    >
      {many ? (
        <div
          data-web-page-tabstrip
          role="tablist"
          className="flex min-w-0 items-center gap-1 border-b border-line/40 bg-line/10 px-1.5 pt-1.5"
        >
          <div
            ref={tabScrollRef}
            data-web-page-tab-scroll
            className="web-page-tab-scroll flex min-w-0 flex-1 items-end gap-0.5 overflow-x-auto"
          >
            {tabs.map((tab) => {
              const selected = tab.messageId === active.messageId
              return (
                <button
                  key={tab.messageId}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  data-web-page-tab={tab.messageId}
                  data-active={selected ? 'true' : 'false'}
                  title={titleOf(tab.messageId, tab.page.url, tab.page.title)}
                  onClick={() => setActiveId(tab.messageId)}
                  className={
                    'flex h-7 min-w-0 max-w-[190px] shrink-0 cursor-pointer items-center gap-1 rounded-t-md border border-b-0 px-2 text-[11px] transition ' +
                    (selected
                      ? 'border-line/60 bg-card text-ink-strong'
                      : 'border-transparent text-ink-soft hover:bg-line/30')
                  }
                >
                  <Globe size={11} className="shrink-0 text-ink-faint" aria-hidden="true" />
                  <span className="min-w-0 truncate">
                    {titleOf(tab.messageId, tab.page.url, tab.page.title)}
                  </span>
                </button>
              )
            })}
          </div>
          {onOpenExternal ? (
            <button
              type="button"
              data-web-page-open-tab
              onClick={() => onOpenExternal(active.page.url, active.page.tabId)}
              title={t('Open in a tab')}
              aria-label={t('Open in a tab')}
              className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-ink-faint transition hover:bg-line/50 hover:text-ink"
            >
              <ExternalLink size={12} aria-hidden="true" />
            </button>
          ) : null}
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
        </div>
      ) : null}

      {tabs.map((tab) => {
        const isActive = tab.messageId === active.messageId
        return (
          <div
            key={tab.messageId}
            role="tabpanel"
            aria-label={titleOf(tab.messageId, tab.page.url, tab.page.title)}
            aria-hidden={many ? !isActive : undefined}
            data-web-page-pane-host={tab.messageId}
            /*
             * Hidden tabs stay laid out (visibility, not display:none) exactly like the document
             * WebPage tabs: an Electron guest that measures 0×0 can fail to attach, and it must
             * already have the final width when it becomes visible so switching does not reflow or
             * reload it. The active pane is the only one in flow and therefore defines card height.
             */
            style={
              many && !isActive
                ? { position: 'absolute', inset: 0, visibility: 'hidden', pointerEvents: 'none' }
                : undefined
            }
          >
            <WebPageMessageCard
              message={{ ...message, id: tab.messageId, text: '', web: tab.page, webTabs: undefined }}
              onOpenExternal={many ? undefined : onOpenExternal}
              agentBusy={agentBusy}
              expanded={expanded}
              onExpandedChange={setExpanded}
              onTitleChange={(title) =>
                setTitles((current) => (current[tab.messageId] === title ? current : { ...current, [tab.messageId]: title }))
              }
              bare={many}
              showHeader={!many}
              active={isActive}
              autoCenter={false}
              autoCollapseOutside={false}
            />
          </div>
        )
      })}
    </div>
  )
}
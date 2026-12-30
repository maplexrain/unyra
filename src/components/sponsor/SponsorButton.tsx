/**
 * Top-bar sponsor entry and the hover-expanding 'thanks' overlay.
 *
 * The overlay has two columns:
 * - Left is the **gesture**: a restrained note, an appreciation code held in warm
 *   light, a signature hint, and the entry to the list page;
 * - Right is the **thanks**: one row per sponsor, name given full width without
 *   truncation, the first and latest each carry a small badge; default date descending
 *   (latest on top), with a one-click switch to 'earliest first'.
 *
 * Visuals and animation all live in `.sponsor-*` in styles/sponsor.css; this file owns
 * data and structure only.
 */

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { ArrowUpDown, ExternalLink, Heart, RotateCw, Sparkles } from 'lucide-react'
import { useHoverMenu } from '../../lib/hoverMenu'
import { t } from '../../i18n'
import {
  fetchLatestSponsorsMarkdown,
  filterRecentSponsors,
  getInitialSponsorsMarkdown,
  isTimePlaceholderName,
  openSponsorsTab,
  parseSponsorsMarkdown,
  type SponsorItem,
} from '../../lib/sponsorDoc'
import sponsorQr from '../../assets/sponsor-qrcode.png'

/** Close after the pointer leaves: there is a gap between button and overlay, so it does not cut off halfway */
const HOVER_CLOSE_MS = 120
/** Exit animation duration */
const MENU_EXIT_MS = 160

export default function SponsorButton() {
  const { open, setOpen, mounted, wrapProps, buttonProps, panelProps } = useHoverMenu({
    closeMs: HOVER_CLOSE_MS,
    exitMs: MENU_EXIT_MS,
    buttonOpens: true,
  })

  // Sponsor list Markdown text (local cache first for instant open, kept in sync dynamically with the GitHub repo)
  const [sponsorsMd, setSponsorsMd] = useState<string>(() => getInitialSponsorsMarkdown())
  // Sort mode: default 'desc' descending (latest sponsor on top)
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc')
  const [syncing, setSyncing] = useState(false)

  const syncFromGitHub = useCallback(() => {
    setSyncing(true)
    void fetchLatestSponsorsMarkdown().then((res) => {
      setSyncing(false)
      if (res.ok && res.content) {
        setSponsorsMd(res.content)
      }
    })
  }, [])

  // On expanding the overlay, pull the latest list from the GitHub repo
  useEffect(() => {
    if (!mounted) return
    syncFromGitHub()
  }, [mounted, syncFromGitHub])

  // Parse the list into a structured array
  const items = useMemo(() => parseSponsorsMarkdown(sponsorsMd), [sponsorsMd])

  // The tooltip only previews sponsors from the last 7 days; the full list lives in sponsors.md
  const recentItems = useMemo(() => filterRecentSponsors(items), [items, mounted])

  const openSponsors = useCallback(() => {
    setOpen(false)
    openSponsorsTab()
  }, [setOpen])

  // Latest sponsor date + first sponsor (the earliest one in the list, given a separate 'first' badge)
  const { latestDate, earliest } = useMemo(() => {
    let latest = ''
    let first: SponsorItem | null = null
    for (const item of items) {
      if (!item.date) continue
      if (item.date > latest) latest = item.date
      if (!first || item.date < first.date) first = item
    }
    return { latestDate: latest, earliest: first }
  }, [items])

  // Organize the displayed recent list by current sort state
  const sortedItems = useMemo(() => {
    const list = [...recentItems]
    list.sort((a, b) => {
      if (!a.date && !b.date) return 0
      if (!a.date) return 1
      if (!b.date) return -1
      return sortOrder === 'desc' ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)
    })
    return list
  }, [recentItems, sortOrder])

  return (
    <div className="no-drag relative shrink-0" {...wrapProps}>
      <button
        type="button"
        title={t('Support')}
        {...buttonProps}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-open={open ? 'true' : 'false'}
        className="sponsor-trigger group relative flex h-8 items-center gap-1.5 rounded-lg border-0 bg-transparent px-2.5 text-[12px] font-medium transition-all duration-150"
      >
        <Heart size={14} className="sponsor-heart" />
        <span className="hidden font-medium sm:inline">{t('Sponsor')}</span>
      </button>

      {mounted && (
        <div className="absolute right-0 top-full z-30 pt-1.5">
          <div
            role="dialog"
            aria-label={t('Support')}
            className={`sponsor-pop ${panelProps.className}`}
          >
            <div className="sponsor-pop__grid">
              {/* Left column: gesture */}
              <section className="sponsor-pop__give">
                <header className="sponsor-pop__head">
                  <span className="sponsor-pop__seal" aria-hidden="true">
                    <Heart size={16} />
                  </span>
                  <div>
                    <h3 className="sponsor-pop__title">{t('Support "Unyra"')}</h3>
                  </div>
                </header>

                {/* QR code */}
                <div className="sponsor-pop__qr">
                  <div className="sponsor-pop__qr-frame">
                    <img src={sponsorQr} alt={t('Maxwell\'s tip QR code')} loading="eager" />
                  </div>
                  <span className="sponsor-pop__qr-cap">{t('Scan with WeChat to sponsor ☕')}</span>
                </div>

                <p className="sponsor-pop__hint">
                  {t('Include a name or contact to be listed in the acknowledgments when sponsoring')}
                </p>
              </section>

              {/* Right column: thanks */}
              <section className="sponsor-pop__honor">
                <header className="sponsor-pop__honor-head">
                  <div className="sponsor-pop__honor-title">
                    <span className="sponsor-pop__honor-icon" aria-hidden="true">
                      <Sparkles size={13} />
                    </span>
                    <h3>{t('Sponsors in the last 7 days')}</h3>
                    <span className="sponsor-pop__count">
                      {t('{0} people').replace('{0}', String(sortedItems.length))}
                    </span>
                  </div>

                  <div className="sponsor-pop__tools">
                    <button
                      type="button"
                      className="sponsor-pop__tool"
                      onClick={syncFromGitHub}
                      disabled={syncing}
                      title={t('Fetch the latest sponsor list from the GitHub repo')}
                    >
                      <RotateCw size={11} className={syncing ? 'sponsor-spin' : undefined} />
                      <span>{syncing ? t('Syncing…') : t('Refresh')}</span>
                    </button>

                    <button
                      type="button"
                      className="sponsor-pop__tool"
                      onClick={() => setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
                      title={
                        sortOrder === 'desc'
                          ? t('Now: newest first — click for oldest first')
                          : t('Now: oldest first — click for newest first')
                      }
                    >
                      <ArrowUpDown size={11} />
                      <span>{sortOrder === 'desc' ? t('Newest first') : t('Oldest first')}</span>
                    </button>
                  </div>
                </header>

                {/* List: recent 7 days only, rows fade in one by one */}
                <div className="sponsor-pop__list">
                  {sortedItems.length === 0 ? (
                    <div className="sponsor-pop__empty">
                      <Heart size={20} />
                      <span>
                        {syncing
                          ? t('Syncing the latest list from GitHub…')
                          : items.length > 0
                            ? t('No sponsors in the last 7 days')
                            : t('No sponsors yet')}
                      </span>
                    </div>
                  ) : (
                    sortedItems.map((item, idx) => (
                      <div
                        key={`${item.name}-${item.date}-${idx}`}
                        className="sponsor-row"
                        style={{ '--i': idx } as CSSProperties}
                      >
                        <span className="sponsor-row__who">
                          {isTimePlaceholderName(item.name) && (
                            <span className="sponsor-row__anon">{t('Anonymous')}</span>
                          )}
                          <span className="sponsor-row__name" title={item.name}>
                            {item.name}
                          </span>
                        </span>
                        {item === earliest && (
                          <span className="sponsor-row__chip sponsor-row__chip--first">
                            {t('First')}
                          </span>
                        )}
                        {item.date !== '' && item.date === latestDate && (
                          <span className="sponsor-row__chip sponsor-row__chip--new">
                            {t('Latest')}
                          </span>
                        )}
                        <span className="sponsor-row__beat" aria-hidden="true">
                          <Heart size={11} />
                        </span>
                        <span className="sponsor-row__date">{item.date}</span>
                      </div>
                    ))
                  )}

                  {/* Last row under the list items: view the rest in sponsors.md */}
                  <button
                    type="button"
                    className="sponsor-pop__end"
                    title={t('Open the sponsor list inside the app')}
                    onClick={openSponsors}
                  >
                    <span className="sponsor-pop__end-more">
                      <span>{t('View more via the details page (sponsors.md)')}</span>
                      <ExternalLink size={10} aria-hidden="true" />
                    </span>
                  </button>
                </div>
              </section>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

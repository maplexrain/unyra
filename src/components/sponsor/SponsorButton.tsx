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
import { ArrowUpDown, Calendar, ExternalLink, Heart, RotateCw, Sparkles } from 'lucide-react'
import { useHoverMenu } from '../../lib/hoverMenu'
import { t } from '../../i18n'
import {
  fetchLatestSponsorsMarkdown,
  getInitialSponsorsMarkdown,
  openSponsorsTab,
  parseSponsorsMarkdown,
  type SponsorItem,
} from '../../lib/sponsorDoc'
import sponsorQr from '../../assets/sponsor-qrcode.png'

/** Close after the pointer leaves: there is a gap between button and overlay, so it does not cut off halfway */
const HOVER_CLOSE_MS = 120
/** Exit animation duration */
const MENU_EXIT_MS = 160

/** First character of the name (split by code point, so emoji and rare chars are not split in half) */
function initialOf(name: string): string {
  const trimmed = name.trim()
  return trimmed ? Array.from(trimmed)[0] : '♥'
}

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

  // Organize the display list by current sort state
  const sortedItems = useMemo(() => {
    const list = [...items]
    list.sort((a, b) => {
      if (!a.date && !b.date) return 0
      if (!a.date) return 1
      if (!b.date) return -1
      return sortOrder === 'desc' ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)
    })
    return list
  }, [items, sortOrder])

  return (
    <div className="no-drag relative shrink-0" {...wrapProps}>
      <button
        type="button"
        title={t('Support')}
        {...buttonProps}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-open={open ? 'true' : 'false'}
        className="sponsor-trigger group relative flex h-7 items-center gap-1.5 rounded-md border-0 bg-transparent px-1.5 text-[12px] font-medium transition-all duration-150"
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
                    <p className="sponsor-pop__sub">{t('Indie-built · a long, careful craft')}</p>
                  </div>
                </header>

                <p className="sponsor-pop__letter">
                  {t(
                    'If Unyra helps your learning and thinking, consider sponsoring future development and maintenance.',
                  )}
                </p>

                {/* QR code: a slowly drifting warm glow behind it */}
                <div className="sponsor-pop__qr">
                  <span className="sponsor-pop__qr-halo" aria-hidden="true" />
                  <span className="sponsor-pop__qr-glint" aria-hidden="true" />
                  <div className="sponsor-pop__qr-frame">
                    <img src={sponsorQr} alt={t('Maxwell\'s tip QR code')} loading="eager" />
                  </div>
                  <span className="sponsor-pop__qr-cap">{t('Scan with WeChat to sponsor ☕')}</span>
                </div>

                <p className="sponsor-pop__hint">
                  {t('Include a name or contact to be listed in the acknowledgments when sponsoring')}
                </p>

                <button
                  type="button"
                  className="sponsor-pop__more"
                  title={t('Open the sponsor list inside the app')}
                  onClick={() => {
                    setOpen(false)
                    openSponsorsTab()
                  }}
                >
                  <span className="sponsor-pop__more-main">
                    <Heart size={12} className="sponsor-pop__more-heart" />
                    <span>{t('View the sponsor honor roll')}</span>
                  </span>
                  <span className="sponsor-pop__more-go" aria-hidden="true">
                    <ExternalLink size={11} />
                  </span>
                </button>
              </section>

              {/* Right column: thanks */}
              <section className="sponsor-pop__honor">
                <header className="sponsor-pop__honor-head">
                  <div className="sponsor-pop__honor-title">
                    <span className="sponsor-pop__honor-icon" aria-hidden="true">
                      <Sparkles size={13} />
                    </span>
                    <h3>{t('Sponsors list')}</h3>
                    <span className="sponsor-pop__count">{sortedItems.length}</span>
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

                {/* Date of the latest sponsorship (the list is live: it changes on sync) */}
                <div className="sponsor-pop__latest">
                  <span className="sponsor-pop__latest-label">
                    <span className="sponsor-pop__live" aria-hidden="true" />
                    <Calendar size={12} />
                    <span>{t('Latest sponsorship')}</span>
                  </span>
                  <span className="sponsor-pop__latest-date">{latestDate || '—'}</span>
                </div>

                {/* List: rows fade in one by one */}
                <div className="sponsor-pop__list">
                  {sortedItems.length === 0 ? (
                    <div className="sponsor-pop__empty">
                      <Heart size={20} />
                      <span>
                        {syncing ? t('Syncing the latest list from GitHub…') : t('No sponsors yet')}
                      </span>
                    </div>
                  ) : (
                    sortedItems.map((item, idx) => (
                      <div
                        key={`${item.name}-${item.date}-${idx}`}
                        className="sponsor-row"
                        style={{ '--i': idx } as CSSProperties}
                      >
                        <span className="sponsor-row__avatar" aria-hidden="true">
                          {initialOf(item.name)}
                        </span>
                        <span className="sponsor-row__name" title={item.name}>
                          {item.name}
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
                </div>

                <footer className="sponsor-pop__foot">
                  <span>{t('From the official GitHub repo')}</span>
                  <span>{t('Kept in sync')}</span>
                </footer>
              </section>
            </div>

            <footer className="sponsor-pop__sign">
              <span>{t('Thank you for crossing paths — may luck stay with you!')}</span>
              <span className="sponsor-pop__sign-by">Made with ❤️ by Maxwell</span>
            </footer>
          </div>
        </div>
      )}
    </div>
  )
}

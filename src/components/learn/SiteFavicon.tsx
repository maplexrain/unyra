/**
 * Site icon for website items (delivery ledger rows and topology web nodes): the target site's
 * favicon when available, falling back to the default globe glyph until it arrives or when the
 * site has none. All callers share one cache keyed by origin in learn/web/faviconCache.
 */
import { memo, useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { DocTypeIcon } from './docTypes'
import {
  ensureFavicon,
  getCachedFavicon,
  isImageDataUrl,
  rememberFavicon,
  subscribeFavicon,
} from '../../learn/web/faviconCache'

export const SiteFavicon = memo(function SiteFavicon({
  url,
  size = 12,
  seed,
  imgClassName = 'h-3 w-3',
  fallback,
}: {
  url: string
  /** Size of the default globe fallback */
  size?: number
  /** Existing data URL (e.g. a web node's cached icon): renders immediately and seeds the shared cache */
  seed?: string
  /** Size classes for the loaded favicon <img>; default 12px */
  imgClassName?: string
  /** Custom fallback (topology passes its own hand-drawn web glyph); omitted = default globe glyph */
  fallback?: ReactNode
}) {
  const snapshot = (): string | null | undefined => getCachedFavicon(url)
  const cached = useSyncExternalStore(subscribeFavicon, snapshot, snapshot)
  const seeded = isImageDataUrl(seed) ? seed : null
  const icon = cached || seeded

  useEffect(() => {
    if (seeded) rememberFavicon(url, seeded)
  }, [url, seeded])

  useEffect(() => {
    void ensureFavicon(url)
  }, [url])

  if (icon) {
    return (
      <img
        src={icon}
        alt=""
        aria-hidden="true"
        draggable={false}
        data-site-favicon="1"
        className={`${imgClassName} shrink-0 select-none rounded-[3px] object-contain`}
      />
    )
  }
  return <>{fallback === undefined ? <DocTypeIcon kind="web" size={size} /> : fallback}</>
})
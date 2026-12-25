/**
 * **Cache fallback view** for web tabs: when the page cannot open (offline, site down, login
 * required, resource expired), show the last successfully fetched body from node data instead
 * of a screen saying 'cannot open this address'.
 *
 * Why it belongs to the node, not the browser: the cache lives in FileData.cachedContent (see
 * learn/v4/model), persists with the node data, and ships in the share package — so when the
 * topology is handed to someone else, they can still see what this card is about.
 *
 * Layout is reading-oriented: a narrow top bar states 'this is a cache, when fetched, why it
 * did not open', below which sits a centered, width-limited, scrollable body. The top bar does
 * not scroll, so it stays clear that what is being read is a cache.
 */
import { RefreshCw } from 'lucide-react'
import { t } from '../../../i18n'

/** Short label of fetch time: month/day within the same year, year included only across years */
function cachedAtLabel(at?: number): string {
  if (!at) return t('Capture time unknown')
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return t('Capture time unknown')
  const pad = (n: number) => String(n).padStart(2, '0')
  const md = `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  return d.getFullYear() === new Date().getFullYear()
    ? t('Captured {0}', md)
    : t('Captured {0}', `${d.getFullYear()}-${md}`)
}

export default function CachedSnapshotView({
  content,
  cachedAt,
  url,
  error,
  onRetry,
}: {
  /** The body text stored on the node (plain text) */
  content: string
  /** Fetch time */
  cachedAt?: number
  /** This page's address (shown in the top bar tooltip, to verify which page the cache belongs to) */
  url?: string
  /** Reason this load failed */
  error: string
  onRetry: () => void
}) {
  return (
    <div className="absolute inset-0 flex flex-col bg-card">
      <div className="flex shrink-0 items-center gap-2.5 border-b border-line px-4 py-2">
        <span className="shrink-0 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium tracking-wide text-amber-700 dark:text-amber-400">
          {t('Cache')}
        </span>
        <span
          className="min-w-0 flex-1 truncate text-[11.5px] text-ink-soft"
          title={[url, error].filter(Boolean).join('\n')}
        >
          {t('Page failed to load ({0}) — showing the last captured copy', error)}
        </span>
        <span className="shrink-0 text-[10.5px] tabular-nums text-ink-faint">{cachedAtLabel(cachedAt)}</span>
        <button
          type="button"
          onClick={onRetry}
          className="flex shrink-0 items-center gap-1 rounded-md border border-line px-2 py-0.5 text-[11.5px] text-ink transition hover:bg-line/50"
        >
          <RefreshCw size={11} />
          {t('Retry')}
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[76ch] whitespace-pre-wrap px-8 py-6 text-[13px] leading-[1.8] text-ink">
          {content}
        </div>
      </div>
    </div>
  )
}

/**
 * 'Sponsor list and special thanks' tab:
 * loads and renders the Markdown original of docs/sponsors.md from the project repo.
 * Opens locally in seconds, syncs remotely dynamically, falls back offline, and supports
 * manual refresh and export.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Download, Heart, RotateCw } from 'lucide-react'
import { t } from '../../i18n'
import { native } from '../../lib/native'
import { renderNote } from '../../lib/markdown'
import { fadeMask, useScrollEdges } from '../../lib/scrollFade'
import {
  fetchLatestSponsorsMarkdown,
  getInitialSponsorsMarkdown,
} from '../../lib/sponsorDoc'

export default function SponsorsDoc() {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const edges = useScrollEdges(scrollRef)

  // First show from local cache or bundled package in seconds, no white screen or network wait.
  const [content, setContent] = useState<string>(() => getInitialSponsorsMarkdown())
  const [refreshing, setRefreshing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  // After mount, silently pull the latest list from the remote project repo; refresh seamlessly when there is new content.
  useEffect(() => {
    let active = true
    void fetchLatestSponsorsMarkdown().then((res) => {
      if (active && res.ok && res.content) {
        setContent(res.content)
      }
    })
    return () => {
      active = false
    }
  }, [])

  // Manual refresh on click.
  const handleRefresh = useCallback(() => {
    if (refreshing) return
    setRefreshing(true)
    setNote(t('Fetching latest list...'))
    void fetchLatestSponsorsMarkdown().then((res) => {
      setRefreshing(false)
      if (res.ok) {
        setContent(res.content)
        setNote(t('Latest list synced'))
      } else {
        setNote(t('Offline; showing local cache'))
      }
      window.setTimeout(() => setNote(null), 2500)
    })
  }, [refreshing])

  // Export the Markdown file.
  const exportDoc = useCallback(() => {
    if (saving) return
    setSaving(true)
    void native()
      .saveText({
        suggestedName: 'unyra-sponsors.md',
        content,
        title: t('Export sponsor list'),
      })
      .then((res) => {
        setSaving(false)
        if (res.ok) setNote(t('Exported'))
        else if (!res.canceled) setNote(res.error ?? t('Export failed'))
        if (res.ok) window.setTimeout(() => setNote(null), 1600)
      })
  }, [content, saving])

  const html = useMemo(() => renderNote(content), [content])

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-paper">
      {/* Page header */}
      <div className="flex shrink-0 items-center gap-2 border-b border-line bg-card/60 px-4 py-2">
        <Heart size={15} className="shrink-0 text-rose-500 fill-rose-500" />
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink-strong">
          {t('Sponsors and special thanks')}
        </span>
        {note && <span className="shrink-0 text-[11px] text-ink-faint transition-opacity">{note}</span>}

        {/* Refresh button */}
        <button
          type="button"
          onClick={handleRefresh}
          disabled={refreshing}
          title={t('Sync latest list from repository')}
          className="flex h-7 items-center gap-1.5 rounded-md border border-line bg-card px-2.5 text-[11.5px] font-medium text-ink-soft transition hover:border-line-strong hover:bg-paper hover:text-ink disabled:opacity-50"
        >
          <RotateCw size={12} className={refreshing ? 'animate-spin text-rose-500' : ''} />
          <span>{t('Refresh')}</span>
        </button>

        {/* Export button */}
        <button
          type="button"
          onClick={exportDoc}
          disabled={saving}
          title={t('Export as .md')}
          className="flex h-7 items-center gap-1.5 rounded-md border border-line bg-card px-2.5 text-[11.5px] font-medium text-ink-soft transition hover:border-line-strong hover:bg-paper hover:text-ink disabled:opacity-50"
        >
          <Download size={13} />
          <span>{t('Export Markdown')}</span>
        </button>
      </div>

      {/* Body: renders markdown */}
      <div
        ref={scrollRef}
        style={{ maskImage: fadeMask(edges, 16), WebkitMaskImage: fadeMask(edges, 16) }}
        className="flex-1 overflow-y-auto px-6 py-8"
      >
        <div className="mx-auto max-w-3xl">
          <div
            className="note-preview prose prose-neutral max-w-none dark:prose-invert"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        </div>
      </div>
    </div>
  )
}

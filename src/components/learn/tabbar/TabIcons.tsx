/*
 * This file owns the two **small icon components** in tabs: the tab-type badge (TabTypeIcon, web
 * tabs carry live info: spinner / site favicon) and the quick mute on video tabs (VideoAudioButton).
 */

import { useEffect, useState } from 'react'
import { Volume2, VolumeX, Presentation, Users, Library } from 'lucide-react'
import { DocTypeIcon, WebTabTypeIcon } from '../docTypes'
import { FileTypeIcon } from '../FileTypeIcon'
import VimIcon from '../VimIcon'
import type { TabRef } from '../../../learn/types'
import { extOf, fileNameOf } from '../../../learn/tabs'
import { subscribeVideoAudio, videoAudioOf } from '../../../learn/video/videoRegistry'
import { t } from '../../../i18n'

function resolveTabFileName(tab: TabRef): string | null {
  if (tab.kind === 'local') {
    if (tab.title && extOf(tab.title)) return tab.title
    return fileNameOf(tab.path)
  }
  if (tab.kind === 'ws') {
    return fileNameOf(tab.seg)
  }
  return null
}

/*
 * Badge icon for the tab type: tell at a glance which document is which in this row.
 * Icons and colors are shared with the left explorer (see components/learn/docTypes) — the same
 * thing looks the same in both places, so the user does not recognize it twice.
 * The slot takes the 16px that used to be the empty space equal in width to the close button (see
 * that slot in the tab below), so the title stays centered in the whole tab — the icon just fills
 * the gap with useful information.
 */
/**
 * Quick mute on a video tab: when the tab plays in the background while the user reads a doc, it
 * can be silenced without switching back. It controls the player's own muted state (registry, see
 * learn/video/videoRegistry); the player's internal mute / volume syncs to the icon through the
 * element's volumechange event. When the registry has no controller yet (creating state / stream
 * not parsed), nothing is drawn.
 */
export function VideoAudioButton({ tabId }: { tabId: string }) {
  const [, bump] = useState(0)
  useEffect(() => subscribeVideoAudio(() => bump((n) => n + 1)), [])
  const ctrl = videoAudioOf(tabId)
  const el = ctrl?.element ?? null
  useEffect(() => {
    if (!el) return
    const sync = () => bump((n) => n + 1)
    el.addEventListener('volumechange', sync)
    return () => el.removeEventListener('volumechange', sync)
  }, [el])
  if (!ctrl) return null
  const muted = ctrl.getMuted()
  return (
    <button
      type="button"
      title={muted ? t('取消静音') : t('静音')}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        ctrl.setMuted(!muted)
      }}
      className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-seal transition hover:bg-line-strong/60"
    >
      {muted ? <VolumeX size={11} /> : <Volume2 size={11} />}
    </button>
  )
}

export function TabTypeIcon({ tab, favicon, loading }: { tab: TabRef; favicon?: string; loading?: boolean }) {
  // Web tab icons carry live state (spinner / site icon, see WebTabTypeIcon in docTypes).
  if (tab.kind === 'web') return <WebTabTypeIcon favicon={favicon} loading={loading} size={13} />

  // Reading state shows no icon: within one tab, reading/editing is just a mode (toggled by the left button group); the tab icon only recognizes file type.

  // External files, workspace files, or suffixed docs: render the matching language / file-type icon from the real file extension.
  const fileName = resolveTabFileName(tab)
  if (fileName) {
    return <FileTypeIcon name={fileName} title={fileName} />
  }

  if (tab.kind === 'vim') {
    return (
      <span
        aria-hidden="true"
        className="flex h-4 w-4 shrink-0 items-center justify-center text-[#019833]"
      >
        <VimIcon size={14} />
      </span>
    )
  }

  if (tab.kind === 'classroom') {
    return (
      <span
        aria-hidden="true"
        className="flex h-4 w-4 shrink-0 items-center justify-center text-sky-400"
      >
        <Presentation size={13} />
      </span>
    )
  }

  if (tab.kind === 'agentTeam') {
    return (
      <span
        aria-hidden="true"
        className="flex h-4 w-4 shrink-0 items-center justify-center text-indigo-500 dark:text-indigo-400"
      >
        <Users size={13} />
      </span>
    )
  }

  if (tab.kind === 'knowledge') {
    return (
      <span
        aria-hidden="true"
        className="flex h-4 w-4 shrink-0 items-center justify-center text-sky-600 dark:text-sky-400"
      >
        <Library size={13} />
      </span>
    )
  }

  return <DocTypeIcon kind={tab.kind} size={13} />
}

/**
 * The video tab **keepalive resident layer**: every video tab open in this cell stays mounted in
 * the DOM; switching to another tab only hides it, does not unmount (the user decided: video
 * pages must keepalive).
 *
 * Both tab kinds live in this layer:
 * - Bound state (ref.videoId set or videoNode already associated with a videoId): the resource
 *   is in the store and the page resolves automatically;
 * - Creation / pending-confirm state (no videoId or videoNode not confirmed yet): input /
 *   claim → confirm as a video resource (callback handed to the workspace).
 */
import { useState, useEffect } from 'react'
import { MonitorPlay } from 'lucide-react'
import { t } from '../../i18n'
import type { LearnStore, LearnTab, TabRef, VideoRecap, VideoResource } from '../../learn/types'
import type { NodeRecord } from '../../learn/v4/types'
import VideoStudyTab, { type VideoCreateDraft } from './VideoStudyTab'

export type VideoTab = LearnTab & { ref: Extract<TabRef, { kind: 'video' }> }

interface Props {
  /** All video tabs mounted in this cell (including the one in creation state) */
  tabs: VideoTab[]
  /** The currently active video tab id; pass null when not a video tab (the whole layer stays mounted, just hidden) */
  activeId: string | null
  /** The whole target's store */
  store?: LearnStore
  /** Commit store changes */
  onCommitStore?: (next: LearnStore) => void
  /** Video resource table (store.videos) */
  videos?: VideoResource[]
  /** Video node table */
  videoNodes?: NodeRecord<'video'>[]
  /** Create / confirm: the workspace persists it, opens the bound tab, closes the creation tab */
  onCreate: (tabId: string, draft: VideoCreateDraft, videoNodeId?: string) => void
  /** Write back the title on resolution success */
  onResolved: (videoId: string, title: string, videoNodeId?: string) => void
  /** Playback position (ms, throttled): the workspace writes it into the video resource; next open returns to it; source is that item's input */
  onProgress: (videoId: string, positionMs: number, source: string) => void
  /** Episode switch: write the 'stationed item' into the resource (reopening the tab returns to the same episode) */
  onSelection: (videoId: string, source: string, title: string) => void
  /** AI video summary done (summary + chapters generated together): written into the resource by source; once generated there is no repeat entry */
  onSaveRecap: (videoId: string, source: string, recap: VideoRecap) => void
}

export default function VideoTabLayer({
  tabs,
  activeId,
  store,
  onCommitStore,
  videos,
  videoNodes,
  onCreate,
  onResolved,
  onProgress,
  onSelection,
  onSaveRecap,
}: Props) {
  // Cold-tab virtualization: mount at most the currently active or recently played 2 video tabs; background tabs do not keep video decoding and the player resident
  const [mountedIds, setMountedIds] = useState<string[]>(() => (activeId ? [activeId] : []))

  useEffect(() => {
    if (!activeId) return
    setMountedIds((prev) => {
      const filtered = prev.filter((id) => id !== activeId && tabs.some((t) => t.id === id))
      return [activeId, ...filtered].slice(0, 2)
    })
  }, [activeId, tabs])

  return (
    <>
      {tabs.map((tab) => {
        const active = tab.id === activeId
        const isMounted = active || mountedIds.includes(tab.id)
        if (!isMounted) return null

        const videoNode =
          (videoNodes ?? []).find(
            (vn) => (tab.ref.nodeId && vn.id === tab.ref.nodeId) || (tab.ref.videoId && vn.data.videoId === tab.ref.videoId)
          ) ?? null
        const videoId = tab.ref.videoId || videoNode?.data.videoId || null
        const resolvedVideoNodeId = tab.ref.nodeId || videoNode?.id
        const resource = videoId ? (videos ?? []).find((v) => v.id === videoId) ?? null : null
        return (
          <div
            key={tab.id}
            data-doc-right=""
            className={active ? 'absolute inset-0 z-10 flex min-h-0 flex-col' : 'absolute inset-0 -z-10 hidden'}
            aria-hidden={!active}
          >
            {tab.ref.videoId && !resource && !resolvedVideoNodeId ? (
              <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-paper p-6 text-center select-none">
                <MonitorPlay size={30} className="text-seal/50" />
                <p className="text-[13px] font-medium text-ink-strong">{t('Video deleted')}</p>
                <p className="max-w-[380px] text-[11.5px] leading-relaxed text-ink-faint">
                  {t('The video resource bound to this tab is gone (possibly deleted); close the tab.')}
                </p>
              </div>
            ) : (
              <VideoStudyTab
                video={resource}
                tabId={tab.id}
                active={active}
                videoNodeId={resolvedVideoNodeId}
                store={store}
                onCommitStore={onCommitStore}
                initialInput={videoNode?.data.input ?? ''}
                onCreate={resource ? undefined : (draft) => onCreate(tab.id, draft, resolvedVideoNodeId)}
                onResolved={(title) => {
                  if (videoId) onResolved(videoId, title, resolvedVideoNodeId)
                }}
                onProgress={(positionMs, source) => {
                  if (videoId) onProgress(videoId, positionMs, source)
                }}
                onSelection={(source, title) => {
                  if (videoId) onSelection(videoId, source, title)
                }}
                onSaveRecap={(source, recap) => {
                  if (videoId) onSaveRecap(videoId, source, recap)
                }}
              />
            )}
          </div>
        )
      })}
    </>
  )
}

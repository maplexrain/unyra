/**
 * Video tab: two forms, one component.
 *
 * - **Create form** (`video` empty, one global instance, key v:new): only an input box + create
 *   button. The input need not be a URL — each loaded plugin claims it via `match()` in turn,
 *   then shows that plugin's `createFields` form; finish filling to create. Plugin and input are
 *   settled at this moment; the user is not asked to refill later.
 * - **Bound form** (`video` set, key v:<id>): the page has **no input component**; entering
 *   the page auto-parses from the resource's "input + fields". Title bar / player / episodes /
 *   subtitle bar unchanged.
 *
 * Both forms go through `lib/videoPlugins' dispatch (match → resolve → host normalization +
 * duration reconciliation). The stream URL is re-registered on every parse (media-relay does
 * not persist); parse results are not persisted with the tab. The video tab is rendered by the
 * workspace's resident keepalive layer (switching away hides without unmounting, playback
 * not interrupted).
 *
 * Refactor notes:
 * - Removed the bottom three columns;
 * - Tab key left column: three rows split evenly vertically, height weight 1:1:1 (episode list,
 *   subtitle list, video segments);
 * - Removed the export-episode-subtitles button and related logic;
 * - Tab key right column: video notes panel, supporting create/delete notes, click to enter the
 *   secondary page for editing;
 * - Note entities are note nodes mounted under the video node in the node universe;
 * - The secondary page top bar has a "insert current video timestamp" button;
 * - Top/bottom bars have shrink gradient masks; the sidebar avoids them (top-[40px] bottom-[56px]).
 *
 * Module split (pure move, behavior and external exports unchanged):
 * - Create-form draft and VideoCreateDraft type → VideoCreateForm.tsx (type re-exported from this file);
 * - Video engine (parse/progress/resume/segments/moji:video jump/audio registration/subtitle-row follow) → useVideoStudy.ts;
 * - Notes mechanism (note list/edit/create/delete/timestamp insert under the video node) → useVideoNotes.ts;
 * - Left overlay (episode/subtitle/segment three rows) → VideoStudySidebar.tsx;
 * - Kept here: Props, overlay toggles and keyboard shortcuts, assembly rendering of the three forms (facade).
 */

import { useEffect, useRef, useState } from 'react'
import { Loader2, MonitorPlay } from 'lucide-react'
import { t } from '../../i18n'
import { isWeb } from '../../lib/native'
import VideoPlayer from './VideoPlayer'
import VideoNotesFloatingWindow from './VideoNotesFloatingWindow'
import VideoCreateForm, { type VideoCreateDraft } from './VideoCreateForm'
import { useVideoStudy } from './useVideoStudy'
import { useVideoNotes } from './useVideoNotes'
import VideoStudySidebar from './VideoStudySidebar'
import type { LearnStore, VideoRecap, VideoResource } from '../../learn/types'

/** Re-export: create-form workspace callback signature (callers still reference this file, see videoTabBridge / VideoTabLayer) */
export type { VideoCreateDraft }

interface Props {
  /** Bound video resource; empty = create form */
  video?: VideoResource | null
  /** Associated video node id (if any) */
  videoNodeId?: string
  /** The whole target's store */
  store?: LearnStore
  /** Submit store modifications */
  onCommitStore?: (next: LearnStore) => void
  /** Initial input (from the video node) */
  initialInput?: string
  /** Create (workspace handles persistence, opens bound tab, closes create tab) */
  onCreate?: (draft: VideoCreateDraft) => void
  /** Write back title on successful parse (resource list shows the real title) */
  onResolved?: (title: string) => void
  /** Playback progress (ms, throttled report): workspace writes it into the video resource; reopening jumps back automatically */
  onProgress?: (positionMs: number, source: string) => void
  /** Episode switch: write "the item it stopped on" into the resource (reopening returns to the same episode) */
  onSelection?: (source: string, title: string) => void
  /** Video segment save: written into the resource by current source */
  onSaveRecap?: (source: string, recap: VideoRecap) => void
  /** Own tab id: the key for audio-control registration (the tab-bar quick mute button looks it up by this) */
  tabId?: string
  /** Whether the tab is active right now: stop playback when switched away (VideoPlayer's active) */
  active?: boolean
}

export default function VideoStudyTab({
  video = null,
  onCreate,
  onResolved,
  onProgress,
  onSelection,
  onSaveRecap,
  tabId,
  active = true,
  videoNodeId,
  store,
  onCommitStore,
  initialInput = '',
}: Props) {
  const bound = !!video

  /* Video engine: parse / progress / resume / segments / jump / audio registration / subtitle-row follow (see useVideoStudy.ts) */
  const engine = useVideoStudy({ video, active, tabId, onResolved, onSelection, onProgress, onSaveRecap })
  const {
    busy,
    error,
    relayUrl,
    source,
    transcript,
    transcriptNote,
    currentMs,
    chaptersBusy,
    switchStill,
    playerRef,
    listRef,
    rowRefs,
    chapterListRef,
    segments,
    activeIdx,
    chapterRows,
    activeChapterIdx,
    totalTranscriptChars,
    runResolve,
    seekMs,
    runChapters,
    triggerAutoChaptersOnPlay,
    handleTimeUpdate,
    handleSeeked,
    applyExternalSubtitle,
  } = engine

  /** Current parsed pagination (episode): shared by timestamp insert and bound-form subtitle label */
  const currentPage = source?.pages?.find((p) => p.current)

  /* Video notes mechanism: note list / edit / timestamp insert under the video node (see useVideoNotes.ts) */
  const notes = useVideoNotes({ store, onCommitStore, videoNodeId, video, initialInput, currentMs, currentPage })
  const {
    videoNotes,
    editingNoteId,
    currentEditingNote,
    draftContent,
    noteTextareaRef,
    handleContentChange,
    handleCreateNote,
    handleRenameNote,
    handleDeleteNote,
    handleSelectNote,
    handleBackToList,
    handleInsertTimestamp,
  } = notes

  /** Left drawer (episode list + subtitle list + video segments): expand/collapse by Tab */
  const [leftOverlayOpen, setLeftOverlayOpen] = useState(false)

  /** Floating window (notes panel): double-click Shift to expand/collapse */
  const [rightOverlayOpen, setRightOverlayOpen] = useState(false)

  /** Timestamp of the last Shift press, used to detect double-click Shift */
  const lastShiftTimeRef = useRef(0)

  /** Keyboard shortcut listener: Tab toggles the left bar, double-click Shift toggles the right floating notes window */
  useEffect(() => {
    if (!active) return

    const isEditingElement = (el: HTMLElement | null) => {
      if (!el) return false
      const tag = el.tagName.toUpperCase()
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (isEditingElement(target)) {
        return
      }

      if (e.key === 'Tab') {
        e.preventDefault()
        setLeftOverlayOpen((prev) => !prev)
        return
      }

      if (e.key === 'Shift') {
        const now = performance.now()
        const delta = now - lastShiftTimeRef.current
        if (delta > 60 && delta < 400) {
          setRightOverlayOpen((prev) => !prev)
          lastShiftTimeRef.current = 0
        } else {
          lastShiftTimeRef.current = now
        }
        return
      }

      lastShiftTimeRef.current = 0
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [active])

  /* ---------- Browser (WebUI) mode ---------- */
  if (isWeb()) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-card p-6 text-center select-none">
        <MonitorPlay size={32} className="text-seal/70" />
        <div className="text-[14px] font-semibold text-ink-strong">{t('Video study is desktop-only')}</div>
        <p className="max-w-md text-[12px] leading-relaxed text-ink-faint">
          {t('Video streams are proxied by a local media channel in the main process (needed for anti-hotlink headers); browser mode lacks this channel.')}
        </p>
      </div>
    )
  }

  /* ---------- Create state ---------- */
  if (!bound) {
    return <VideoCreateForm video={video} initialInput={initialInput} onCreate={onCreate} />
  }

  const pageLabel = currentPage ? 'P' + currentPage.page + ' ' + currentPage.title : undefined
  const hasTranscript = !!transcript?.segments?.length

  /**
   * Left overlay (expand/collapse by Tab): episode / subtitle / video segments three rows split
   * evenly vertically; implementation in VideoStudySidebar.tsx (layout note from the original
   * leftOverlay included).
   */
  const leftOverlay = (
    <VideoStudySidebar
      open={leftOverlayOpen}
      source={source}
      busy={busy}
      segments={segments}
      activeIdx={activeIdx}
      chapterRows={chapterRows}
      activeChapterIdx={activeChapterIdx}
      chaptersBusy={chaptersBusy}
      totalTranscriptChars={totalTranscriptChars}
      hasTranscript={hasTranscript}
      transcriptNote={transcriptNote}
      listRef={listRef}
      rowRefs={rowRefs}
      chapterListRef={chapterListRef}
      onClose={() => setLeftOverlayOpen(false)}
      onResolveSource={(nextSource) => void runResolve(nextSource, video?.fields)}
      onSeekMs={seekMs}
      onRunChapters={(force) => void runChapters(force)}
    />
  )

  /**
   * Floating video notes window:
   * - floats inside the player container; freely draggable and resizable, position and size
   *   persisted;
   * - default size 600x400, default position vertically centered on the right;
   * - mounted under the current video node; supports creating / deleting / editing notes
   *   and inserting timestamps.
   */
  const rightOverlay = (
    <VideoNotesFloatingWindow
      open={rightOverlayOpen}
      onClose={() => setRightOverlayOpen(false)}
      currentMs={currentMs}
      videoNotes={videoNotes}
      editingNoteId={editingNoteId}
      currentEditingNote={currentEditingNote}
      draftContent={draftContent}
      onContentChange={handleContentChange}
      onCreateNote={handleCreateNote}
      onRenameNote={handleRenameNote}
      onDeleteNote={handleDeleteNote}
      onSelectNote={handleSelectNote}
      onBackToList={handleBackToList}
      onInsertTimestamp={handleInsertTimestamp}
      noteTextareaRef={noteTextareaRef}
    />
  )

  /* ---------- Bound form: no input component, auto-parsed ---------- */
  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-paper select-none">
      {/* Error banner */}
      {error && (
        <div className="shrink-0 border-b border-red-400/30 bg-red-400/10 px-3 py-1.5 text-[12px] leading-relaxed text-red-500 dark:text-red-300">
          {error}
        </div>
      )}

      {source && relayUrl ? (
        <div className="relative min-h-0 flex-1 bg-black overflow-hidden">
          <VideoPlayer
            ref={playerRef}
            src={relayUrl}
            active={active}
            title={source.title}
            durationMs={source.durationMs}
            transcript={transcript}
            leftOverlay={leftOverlay}
            leftOverlayOpen={leftOverlayOpen}
            onToggleLeftOverlay={() => setLeftOverlayOpen((v) => !v)}
            rightOverlay={rightOverlay}
            rightOverlayOpen={rightOverlayOpen}
            onToggleRightOverlay={() => setRightOverlayOpen((v) => !v)}
            subLabel={pageLabel}
            transitionStill={switchStill}
            chapters={chapterRows.length ? chapterRows : null}
            onPlay={triggerAutoChaptersOnPlay}
            onTimeUpdate={handleTimeUpdate}
            onSeeked={handleSeeked}
            onExternalSubtitleLoaded={applyExternalSubtitle}
          />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center select-none">
          {busy ? (
            <>
              <Loader2 size={26} className="animate-spin text-seal/70" />
              <p className="text-[12px] text-ink-faint">{t('Resolving the video source…')}</p>
            </>
          ) : (
            <>
              <MonitorPlay size={30} className="text-seal/50" />
              <p className="max-w-[420px] text-[12px] leading-relaxed text-ink-faint">
                {t('This video has not resolved yet: check the plugin is enabled and credentials set, then reopen this tab.')}
              </p>
            </>
          )}
        </div>
      )}
    </div>
  )
}

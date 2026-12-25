import { useEffect, useRef, useState } from 'react'
import { Brain, Columns2, Eye, ListTree, Network, Pencil } from 'lucide-react'
import type { OutlineHandle } from '../../lib/outline'
import type { DocView, TabRef } from '../../learn/types'
import { t } from '../../i18n'
import { useVimEnabled } from '../../lib/vimSettings'
import { ensureVimConfigFile } from '../../lib/vimConfig'
import DocOutline from './DocOutline'
import DocRelations from './DocRelations'
import VimIcon from './VimIcon'
import VimFloatTip from './VimFloatTip'
import { toggleEditorPreview, subscribeEditorPreview } from './editor/previewBus'
import { loadMemoryMode, subscribeMemoryMode, toggleMemoryMode } from '../../lib/memoryMode'
import MemoryModeTip from './MemoryModeTip'
import type { NodeRelations, RelationItem } from './docRelations/computeRelations'
import { NOTE_FORMAT_META, type NoteFormat } from '../../learn/noteFormat'
import NoteFormatTip from './NoteFormatTip'
import { AnnotStatsButton } from './AnnotStatsTip'
import { SideRail, RailButton } from './surface/SideRail'
import { useAnnotHost } from './annotStatsHost'

/**
 * Floating tool strip on the left of the document area (vertical) — one set per pane.
 *
 * It anchors to the **tab container** (GroupBody's relative layer), not to the editing column:
 * when editing and preview columns swap (:preview switch / double-click divider), it stays
 * put — it is this page's **mode switch** (read ↔ edit), not part of the edit bar.
 *
 * Its reserved space (left-column gap) also lives at the container layer: GroupBody's body
 * box adds pl-[50px] under the same condition ('whether the strip renders', hasDocFloat),
 * and the body starts after it — after a column swap, neither leftmost column (edit or
 * preview) is covered, and no ownerless empty column is left behind.
 *
 * Includes: read/edit mode toggle (same tab switches in place, icon inverted to show the
 * target action), split-pane live preview toggle, Vim mode card, related nodes, and title
 * outline (pops right on hover). Follows the strict square-corner spec (rounded-none).
 */

interface Props {
  /** Which view this pane uses (source / preview) and whether preview is available (md / html only) */
  view: DocView
  previewable: boolean
  /** Current tab id: annotation stats are slotted by it; a pane sees only its own annotations */
  annotScope?: string
  /** The message shown when preview is unavailable. 'Cannot preview' has two cases (unsupported file type, empty note) and must be stated separately */
  previewHint?: string
  /** Split-pane preview state key for the current tab (same convention as LiveSplitPreview's storageKey, see GroupBody) */
  previewKey?: string
  onSwitchView: (view: DocView) => void
  /**
   * Outline handle slot for the current document (see OutlineHandle in lib/outline).
   */
  outlineSlot?: { current: OutlineHandle | null }
  /** Open the Vim config file tab */
  onOpenVimConfig?: (path: string) => void
  /** Memory-mode document key (teaching docs only): button and tip read/write this document's state by it */
  memoryKey?: string
  /** Categorized nodes related to the current node (parent / child / sibling) */
  relations?: NodeRelations
  /** Click to open the related node */
  onOpenRelation?: (ref: TabRef, item?: RelationItem) => void
  /** Note source format (exists only on the note tab) */
  noteFormat?: NoteFormat
  /** Switch the note source format */
  onChangeNoteFormat?: (fmt: NoteFormat) => void
}

/** After the pointer leaves the button/overlay, wait this long before treating it as truly left: a gap between the two must not make the overlay flash away */
const LEAVE_GRACE_MS = 180
/** Exit animation duration (matches moji-tip-out in motion.css): unmount only after it plays out */
const HIDE_MS = 150
/** While the overlay is open, follow the 'current section being read' refresh cadence (moves only when activeIndex changes) */
const FOLLOW_MS = 300

export default function DocFloat({
  view,
  previewable,
  annotScope,
  previewHint,
  previewKey,
  onSwitchView,
  outlineSlot,
  relations,
  onOpenRelation,
  onOpenVimConfig,
  memoryKey,
  noteFormat,
  onChangeNoteFormat,
}: Props) {
  /**
   * Overlay three states: closed (not mounted) → open (expanded) → closing (exit animation) →
   * closed.
   */
  const [phase, setPhase] = useState<'closed' | 'open' | 'closing'>('closed')
  /** Snapshot taken once at open; while open, periodically align with the handle */
  const [snap, setSnap] = useState<{ items: OutlineHandle['items']; activeIndex: number } | null>(null)
  const [vimEnabled, setVimEnabled] = useVimEnabled()
  const [vimTipOpen, setVimTipOpen] = useState(false)
  const vimLeaveTimer = useRef<number | undefined>(undefined)
  const [formatTipOpen, setFormatTipOpen] = useState(false)
  const formatLeaveTimer = useRef<number | undefined>(undefined)
  const timers = useRef<{ leave?: number; hide?: number; follow?: number }>({})
  const [relPhase, setRelPhase] = useState<'closed' | 'open' | 'closing'>('closed')
  const relTimers = useRef<{ leave?: number; hide?: number }>({})
  /** Whether memory mode is on (button pressed state): subscribed by document key; the button follows when the range/seed changes in the tip */
  const [memOn, setMemOn] = useState(() => (memoryKey ? loadMemoryMode(memoryKey).on : false))
  const [memTipOpen, setMemTipOpen] = useState(false)
  const memLeaveTimer = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (!memoryKey) return
    setMemOn(loadMemoryMode(memoryKey).on)
    return subscribeMemoryMode((key, s) => {
      if (key === memoryKey) setMemOn(s.on)
    })
  }, [memoryKey])
  const [splitPreviewOpen, setSplitPreviewOpen] = useState(false)
  /** Annotations for this document (body components register by tab slot, see annotStatsHost): undefined = this tab has no countable carrier */
  const annotHost = useAnnotHost(annotScope)

  // The mention broadcast only recognizes the current document's key: the key switches with the tab, and the subscription follows (the old subscription has detached by the key-switch frame, no cross-talk)
  useEffect(() => {
    return subscribeEditorPreview((force, key) => {
      if (key !== undefined && key !== previewKey) return
      setSplitPreviewOpen((prev) => (force !== undefined ? force : !prev))
    })
  }, [previewKey])

  useEffect(
    () => () => {
      if (timers.current.leave !== undefined) window.clearTimeout(timers.current.leave)
      if (timers.current.hide !== undefined) window.clearTimeout(timers.current.hide)
      if (timers.current.follow !== undefined) window.clearInterval(timers.current.follow)
      if (relTimers.current.leave !== undefined) window.clearTimeout(relTimers.current.leave)
      if (relTimers.current.hide !== undefined) window.clearTimeout(relTimers.current.hide)
      if (memLeaveTimer.current !== undefined) window.clearTimeout(memLeaveTimer.current)
      if (vimLeaveTimer.current !== undefined) window.clearTimeout(vimLeaveTimer.current)
      if (formatLeaveTimer.current !== undefined) window.clearTimeout(formatLeaveTimer.current)
    },
    [],
  )

  const openFormatTipNow = () => {
    if (formatLeaveTimer.current !== undefined) {
      window.clearTimeout(formatLeaveTimer.current)
      formatLeaveTimer.current = undefined
    }
    setFormatTipOpen(true)
  }

  const closeFormatTipSoon = () => {
    if (formatLeaveTimer.current !== undefined) return
    formatLeaveTimer.current = window.setTimeout(() => {
      formatLeaveTimer.current = undefined
      setFormatTipOpen(false)
    }, LEAVE_GRACE_MS)
  }

  const openVimTipNow = () => {
    if (vimLeaveTimer.current !== undefined) {
      window.clearTimeout(vimLeaveTimer.current)
      vimLeaveTimer.current = undefined
    }
    setVimTipOpen(true)
  }

  const closeVimTipSoon = () => {
    if (vimLeaveTimer.current !== undefined) return
    vimLeaveTimer.current = window.setTimeout(() => {
      vimLeaveTimer.current = undefined
      setVimTipOpen(false)
    }, LEAVE_GRACE_MS)
  }

  /** Exit path: play the collapse animation first, remove the overlay from the DOM only after it ends */
  const beginClose = () => {
    if (timers.current.hide !== undefined) return
    if (timers.current.follow !== undefined) window.clearInterval(timers.current.follow)
    timers.current.follow = undefined
    setPhase((p) => (p === 'closed' ? p : 'closing'))
    timers.current.hide = window.setTimeout(() => {
      timers.current.hide = undefined
      setPhase('closed')
      setSnap(null)
    }, HIDE_MS)
  }

  const openNow = () => {
    if (timers.current.leave !== undefined) window.clearTimeout(timers.current.leave)
    if (timers.current.hide !== undefined) window.clearTimeout(timers.current.hide)
    timers.current.leave = undefined
    timers.current.hide = undefined
    const h = outlineSlot?.current ?? null
    if (!h || !h.items.length) return
    setSnap({ items: h.items, activeIndex: h.activeIndex })
    setPhase('open')
    if (timers.current.follow === undefined) {
      timers.current.follow = window.setInterval(() => {
        const cur = outlineSlot?.current ?? null
        if (!cur || !cur.items.length) {
          beginClose()
          return
        }
        setSnap((prev) =>
          prev && prev.items === cur.items && prev.activeIndex === cur.activeIndex
            ? prev
            : { items: cur.items, activeIndex: cur.activeIndex },
        )
      }, FOLLOW_MS)
    }
  }

  const beginCloseRelations = () => {
    if (relTimers.current.hide !== undefined) return
    setRelPhase((p) => (p === 'closed' ? p : 'closing'))
    relTimers.current.hide = window.setTimeout(() => {
      relTimers.current.hide = undefined
      setRelPhase('closed')
    }, HIDE_MS)
  }

  const openRelationsNow = () => {
    if (relTimers.current.leave !== undefined) window.clearTimeout(relTimers.current.leave)
    if (relTimers.current.hide !== undefined) window.clearTimeout(relTimers.current.hide)
    relTimers.current.leave = undefined
    relTimers.current.hide = undefined
    setRelPhase('open')
  }

  const closeRelationsSoon = () => {
    if (relTimers.current.leave !== undefined) return
    relTimers.current.leave = window.setTimeout(() => {
      relTimers.current.leave = undefined
      beginCloseRelations()
    }, LEAVE_GRACE_MS)
  }

  const closeSoon = () => {
    if (timers.current.leave !== undefined) return
    timers.current.leave = window.setTimeout(() => {
      timers.current.leave = undefined
      beginClose()
    }, LEAVE_GRACE_MS)
  }

  return (
    <SideRail variant="float" attrs={{ 'data-doc-float': '' }}>
        {/*           1. Read / edit mode toggle button:           the same tab switches mode in place (no longer opens a paired tab) — edit state shows           Eye (switch to read), read state shows Pencil (switch to edit). Media previews (image           / audio / video / PDF) have no mode, so the whole button does not appear.         */}
        {view !== 'media' && (
          <RailButton
            pressed={view === 'source'}
            disabled={view === 'source' && !previewable}
            title={
              view === 'source'
                ? previewable
                  ? t('Switch to reading mode')
                  : (previewHint ?? t('This file cannot be previewed (only Markdown and HTML are supported); source only'))
                : t('Switch to edit mode')
            }
            onClick={() => onSwitchView(view === 'source' ? 'preview' : 'source')}
          >
            {view === 'source' ? (
              <Eye size={15} className="transition-colors" />
            ) : (
              <Pencil size={15} className="transition-colors" />
            )}
          </RailButton>
        )}

        {/*
          Annotation stats: entry to every mark on this document (highlight / note / recall).
          Hovering opens a tip listing them all (see AnnotStatsTip); the button itself shows
          no count. Location / edit / delete are available only through NodeNote, registered
          via annotStatsHost; with no learning node (local file) there are no annotations,
          so the button is not rendered.
        */}
        {annotHost && (
          <AnnotStatsButton
            variant="doc"
            annotations={annotHost.annotations}
            onLocate={annotHost.onLocate}
            onEdit={annotHost.onEdit}
            onDelete={annotHost.onDelete}
          />
        )}

        {/*           2. Persistent split-pane side-by-side preview button (user specified persistent):           stays on previewable documents; in read state clicking = switch to edit mode and           expand the split pane; in edit state it toggles the split pane.         */}
        {view !== 'media' && previewable && (
          <RailButton
            pressed={splitPreviewOpen}
            active={splitPreviewOpen && view === 'source'}
            title={
              splitPreviewOpen
                ? t('Close split preview (:preview)')
                : t('Open live split preview (:preview)')
            }
            onClick={() => {
              if (view !== 'source') {
                onSwitchView('source')
                toggleEditorPreview(true, previewKey)
              } else {
                toggleEditorPreview(undefined, previewKey)
              }
            }}
          >
            <Columns2 size={15} className="transition-colors" />
          </RailButton>
        )}

        {/*
          Note source-format button (shown only on the note tab):
          shows the current format (MD / TXT / HTML / TYP). Hovering opens a tip to pick
          plain text / markdown / html / typst, and to set any of them as the default
          format for newly created notes.
        */}
        {noteFormat && onChangeNoteFormat && (
          <div
            className="relative"
            onMouseEnter={openFormatTipNow}
            onMouseLeave={closeFormatTipSoon}
          >
            <RailButton
              expanded={formatTipOpen}
              title={t('Note source format: {0} (hover to switch or set default)', NOTE_FORMAT_META[noteFormat]?.label ?? noteFormat)}
              className="font-mono text-[10px] font-bold tracking-tight"
            >
              {NOTE_FORMAT_META[noteFormat]?.badge ?? noteFormat.toUpperCase()}
            </RailButton>

            {formatTipOpen && (
              <NoteFormatTip
                currentFormat={noteFormat}
                onSelectFormat={(fmt) => {
                  onChangeNoteFormat(fmt)
                }}
              />
            )}
          </div>
        )}

        {/*           Vim mode card: hovering pops a tip showing the one-toggle switch and the config           file (.vimrc) open button. Classic green angled-shield Vim logo, high recognizability.         */}
        <div
          className="relative"
          onMouseEnter={openVimTipNow}
          onMouseLeave={closeVimTipSoon}
        >
          <RailButton
            expanded={vimTipOpen}
            title={t('Vim mode settings')}
            active={vimEnabled}
            activeClassName="border-[#019833]/50 bg-[#019833]/15 text-[#019833] shadow-xs"
            className={vimEnabled ? '' : 'opacity-60 hover:opacity-100'}
          >
            <VimIcon size={14} className="transition-transform group-hover:scale-105" />
          </RailButton>

          {vimTipOpen && (
            <VimFloatTip
              enabled={vimEnabled}
              onToggle={() => setVimEnabled(!vimEnabled)}
              onOpenConfig={async () => {
                const path = await ensureVimConfigFile()
                if (path) {
                  onOpenVimConfig?.(path)
                  setVimTipOpen(false)
                }
              }}
            />
          )}
        </div>

        
        {/*
          2. Relations button: sits below the source/preview toggle.
          Hovering opens a tip listing related nodes, grouped as parent / child / sibling.
        */}
        {/*
          Memory mode (teaching docs only): masks some block elements of the body under a
          persistent random seed; hover reveals them — a self-test of active recall. The
          button toggles it; hovering opens a slider to adjust coverage and random layout.
        */}
        {view === 'preview' && memoryKey && (
          <div
            className="relative"
            onMouseEnter={() => {
              if (memLeaveTimer.current !== undefined) {
                window.clearTimeout(memLeaveTimer.current)
                memLeaveTimer.current = undefined
              }
              setMemTipOpen(true)
            }}
            onMouseLeave={() => {
              if (memLeaveTimer.current !== undefined) return
              memLeaveTimer.current = window.setTimeout(() => {
                memLeaveTimer.current = undefined
                setMemTipOpen(false)
              }, LEAVE_GRACE_MS)
            }}
          >
            <RailButton
              pressed={memOn}
              title={t('Memory mode: mask part of the text for self-testing (hover to adjust range, reshuffle)')}
              active={memOn}
              className={memOn ? '' : 'opacity-60 hover:opacity-100'}
              onClick={() => toggleMemoryMode(memoryKey)}
            >
              <Brain size={15} />
            </RailButton>
            {memTipOpen && <MemoryModeTip docKey={memoryKey} state={loadMemoryMode(memoryKey)} />}
          </div>
        )}

        {relations && (
          <div className="relative" onMouseEnter={openRelationsNow} onMouseLeave={closeRelationsSoon}>
            <RailButton
              expanded={relPhase === 'open'}
              title={t('Related nodes: hover to see parents, children, and siblings')}
            >
              <Network size={15} className="transition-colors" />
            </RailButton>
            {relPhase !== 'closed' && (
              <DocRelations
                relations={relations}
                closing={relPhase === 'closing'}
                onSelect={(item) => {
                  beginCloseRelations()
                  onOpenRelation?.(item.tabRef, item)
                }}
                onDismiss={beginCloseRelations}
              />
            )}
          </div>
        )}

        {/* 3. Headings outline: tree icon; hovering pops the outline list card to the right */}
        {view === 'preview' && (
          <div className="relative" onMouseEnter={openNow} onMouseLeave={closeSoon}>
            <RailButton
              expanded={phase === 'open'}
              title={t('Outline: hover to expand, click an entry to jump to that heading')}
            >
              <ListTree size={15} className="transition-colors" />
            </RailButton>
            {phase !== 'closed' && snap && (
              <DocOutline
                items={snap.items}
                activeIndex={snap.activeIndex}
                closing={phase === 'closing'}
                onJump={(index) => outlineSlot?.current?.jump(index)}
                onDismiss={beginClose}
              />
            )}
          </div>
        )}
    </SideRail>
  )
}

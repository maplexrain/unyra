/**
 * Global floating resource explorer.
 *
 * Takes no layout: a draggable, resizable floating window; drag the header to move it, all four
 * edges and four corners resize. Inside, the layout is a two-pane file explorer:
 * - left: global goal list (all goals flat, no hierarchy), as a vertical sidebar;
 * - right: the current goal's resources, laid out as a Windows-style icon grid grouped by
 *   category (study docs / super docs / test papers / notes / classroom / videos / workspace
 *   projects / files / static assets). The parent-child relation in the node universe does not
 *   show here — same-category resources are all siblings. The only exception is 'workspace
 *   project': it declares a real directory, whose files are only visible when expanded
 *   recursively by disk hierarchy.
 *
 * Width 300–400, default 400; height 30–70vh, default 60vh (see lib/appearance); when collapsed
 * it slides out toward the nearest side and fades, leaving no narrow rail.
 */
import { useEffect, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, FolderTree, Move } from 'lucide-react'
import type { LearnStore, TabRef } from '../../../learn/types'
import { goalOfAgentPageInView } from '../../../learn/groups'
import { t } from '../../../i18n'
import { useFloatingExplorerSize } from './useFloatingExplorerSize'
import { goalRevealPath, nodeRevealPath, revealDiskPath } from './revealInFileManager'
import { RevealMenuItem } from './revealMenuItem'
import ExplorerGoalsSidebar from './ExplorerGoalsSidebar'
import ExplorerFilePane from './ExplorerFilePane'

export interface FloatingResourceExplorerProps {
  store: LearnStore
  open: boolean
  closing: boolean
  onCollapse: () => void
  onNewGoal: () => void
  /** Learning-goal context menu: inline rename (an empty title is ignored) */
  onRenameGoal?: (goalId: string, title: string) => void
  /** Learning-goal deletion (context menu or inline delete button): the row button switches to inline confirmation; the host performs deletion once confirmed */
  onDeleteGoal?: (goalId: string) => void
  onOpenGoal: (goalId: string) => void
  onOpenTab: (ref: TabRef) => void
  /** Active tab entry (preview): used on single-click in the explorer, landing on a tab that can be displaced by the next preview */
  onPreviewTab?: (ref: TabRef) => void
  onToast?: (msg: string) => void
  /** Rendered inside the unified workspace window: fills the tab body without its own floating frame. */
  embedded?: boolean
}

export default function FloatingResourceExplorer({
  store,
  open,
  closing,
  onCollapse,
  onNewGoal,
  onOpenGoal,
  onRenameGoal,
  onDeleteGoal,
  onOpenTab,
  onPreviewTab,
  onToast,
  embedded = false,
}: FloatingResourceExplorerProps) {
  const {
    width,
    height,
    pos,
    active,
    panelRef,
    onMoveDown,
    onEdgeDown,
    onPointerMove,
    onPointerUp,
  } = useFloatingExplorerSize()
  /*
   * The read path for 'current goal' must match the agent page: which conversation the agent
   * tab shows is decided by **the goal bound to that tab itself** (AgentTeamPage → AgentSlot's
   * tabGoalId), while activeGoalId is the criterion for the top bar / explorer. The write paths
   * are already aligned (open, activate and close destinations all carry activeGoalId over, see
   * goalToFollow); here we add a read-time fallback: if the screen in view is some goal's agent
   * page, take that as the source — otherwise once the two paths diverge, the user sees 'the page
   * chats with a's conversation while the explorer highlights b'.
   */
  const shownGoalId = goalOfAgentPageInView(store.docArea)
  const activeGoalId = shownGoalId ?? store.activeGoalId
  const currentGoalId = activeGoalId ?? store.goals[0]?.id ?? null
  const currentGoal = store.goals.find((g) => g.id === currentGoalId) ?? null
  /** Goal row context menu and inline rename: the menu only stores coordinates and goal id; renaming happens inline */
  const [goalMenu, setGoalMenu] = useState<{ x: number; y: number; goalId: string } | null>(null)
  /** Node tile context menu: only coordinates and node id; the reveal path resolves on render */
  const [nodeMenu, setNodeMenu] = useState<{ x: number; y: number; nodeId: string } | null>(null)
  const [editingGoalId, setEditingGoalId] = useState<string | null>(null)
  const [confirmingGoalId, setConfirmingGoalId] = useState<string | null>(null)
  const [goalDraft, setGoalDraft] = useState('')

  useEffect(() => {
    if (!goalMenu && !nodeMenu) return
    const dismiss = () => {
      setGoalMenu(null)
      setNodeMenu(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss()
    }
    window.addEventListener('mousedown', dismiss)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', dismiss)
      window.removeEventListener('keydown', onKey)
    }
  }, [goalMenu, nodeMenu])

  const beginRenameGoal = (goalId: string) => {
    const goal = store.goals.find((g) => g.id === goalId)
    if (!goal) return
    setGoalDraft(goal.title || goal.question || '')
    setEditingGoalId(goalId)
    setConfirmingGoalId(null)
    setGoalMenu(null)
  }

  const commitRenameGoal = () => {
    if (!editingGoalId) return
    const next = goalDraft.trim()
    if (next) onRenameGoal?.(editingGoalId, next)
    setEditingGoalId(null)
  }

  /** Reveal a resolved absolute path in the system file manager; close both menus on click */
  const handleReveal = async (path: string) => {
    setGoalMenu(null)
    setNodeMenu(null)
    const ok = await revealDiskPath(path)
    if (!ok) onToast?.(t('Cannot locate the folder'))
  }

  if (!open) return null

  const vw = typeof window === 'undefined' ? 1280 : window.innerWidth
  const center = pos.x + width / 2
  // Collapse / expand both slide toward the side closer to the window center; the direction is delegated to a CSS variable shared by both keyframe sets
  const exitX = center < vw / 2 ? -(pos.x + width + 32) : vw - pos.x + 32
  const panelStyle: React.CSSProperties = {
    left: pos.x,
    top: pos.y,
    width,
    height: `${height}px`,
    '--explorer-exit-x': `${Math.round(exitX)}px`,
    animation: closing
      ? 'moji-explorer-out 190ms cubic-bezier(0.4, 0, 1, 1) both'
      : 'moji-explorer-in 220ms cubic-bezier(0.2, 0.9, 0.3, 1) both',
    pointerEvents: closing ? 'none' : 'auto',
  } as React.CSSProperties

  return (
    <aside
      ref={panelRef}
      aria-label={t('File explorer')}
      data-resource-explorer={embedded ? 'embedded' : closing ? 'closing' : 'expanded'}
      style={embedded ? undefined : panelStyle}
      className={
        embedded
          ? 'relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-paper/30'
          : 'fixed z-40 flex flex-col overflow-hidden rounded-xl border border-line-strong bg-card/95 shadow-[0_18px_60px_rgba(31,27,23,0.24)] backdrop-blur'
      }
    >
      {/* Four edges */}
      {!embedded && (
        <>
      <div
        role="separator"
        aria-orientation="vertical"
        title={t('Drag to resize explorer width')}
        onPointerDown={onEdgeDown('e')}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="absolute bottom-3 right-0 top-3 z-10 w-1.5 cursor-col-resize bg-transparent transition hover:bg-seal/25"
      />
      <div
        role="separator"
        aria-orientation="vertical"
        title={t('Drag to resize explorer width')}
        onPointerDown={onEdgeDown('w')}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="absolute bottom-3 left-0 top-3 z-10 w-1.5 cursor-col-resize bg-transparent transition hover:bg-seal/25"
      />
      <div
        role="separator"
        aria-orientation="horizontal"
        title={t('Drag to resize explorer height')}
        onPointerDown={onEdgeDown('s')}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="absolute bottom-0 left-3 right-3 z-10 h-1.5 cursor-row-resize bg-transparent transition hover:bg-seal/25"
      />
      <div
        role="separator"
        aria-orientation="horizontal"
        title={t('Drag to resize explorer height')}
        onPointerDown={onEdgeDown('n')}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="absolute left-3 right-3 top-0 z-10 h-1.5 cursor-row-resize bg-transparent transition hover:bg-seal/25"
      />
      {/* Four corners: overlap the edge lines, taking over diagonal resizing first */}
      {(
        [
          ['nw', 'cursor-nwse-resize left-0 top-0'],
          ['ne', 'cursor-nesw-resize right-0 top-0'],
          ['sw', 'cursor-nesw-resize bottom-0 left-0'],
          ['se', 'cursor-nwse-resize bottom-0 right-0'],
        ] as const
      ).map(([edge, cls]) => (
        <div
          key={edge}
          role="separator"
          aria-label={t('Drag to resize explorer')}
          title={t('Drag to resize explorer')}
          onPointerDown={onEdgeDown(edge)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          className={'absolute z-20 h-3 w-3 ' + cls}
        />
      ))}
        </>
      )}

      {!embedded && (
      <header
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return
          onMoveDown(e)
        }}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className={
          'flex h-10 shrink-0 items-center gap-2 border-b border-line/70 px-2.5 select-none ' +
          (active === 'move' ? 'cursor-grabbing' : 'cursor-grab')
        }
      >
        <span className="flex h-5 w-4 shrink-0 items-center justify-center text-ink-faint">
          <Move size={12} />
        </span>
        <FolderTree size={14} className="text-seal" />
        <span className="min-w-0 flex-1 text-[12px] font-semibold tracking-wide text-ink-strong">
          {t('File explorer')}
        </span>
        <button
          type="button"
          title={t('Collapse file explorer')}
          onClick={onCollapse}
          className="flex h-6 w-6 items-center justify-center rounded-md text-ink-faint transition hover:bg-line/60 hover:text-ink"
        >
          <ChevronLeft size={14} />
        </button>
      </header>
      )}

      <div className="flex min-h-0 flex-1">
        <ExplorerGoalsSidebar
          goals={store.goals}
          activeGoalId={activeGoalId}
          editingGoalId={editingGoalId}
          confirmingGoalId={confirmingGoalId}
          goalDraft={goalDraft}
          onGoalDraftChange={setGoalDraft}
          onNewGoal={onNewGoal}
          onOpenGoal={(goalId) => {
            setConfirmingGoalId(null)
            onOpenGoal(goalId)
          }}
          onCommitRename={commitRenameGoal}
          onCancelRename={() => setEditingGoalId(null)}
          onRequestDelete={setConfirmingGoalId}
          onConfirmDelete={(goalId) => {
            setConfirmingGoalId(null)
            onDeleteGoal?.(goalId)
          }}
          onGoalContextMenu={(e: ReactMouseEvent<HTMLButtonElement>, goalId) => {
            e.preventDefault()
            setConfirmingGoalId(null)
            setGoalMenu({ x: e.clientX, y: e.clientY, goalId })
          }}
        />

        <ExplorerFilePane
          store={store}
          goalId={currentGoalId}
          goal={currentGoal}
          onOpenTab={onOpenTab}
          onPreviewTab={onPreviewTab}
          onToast={onToast}
          onNodeContextMenu={(e, nodeId) => {
            e.preventDefault()
            setNodeMenu({ x: e.clientX, y: e.clientY, nodeId })
          }}
        />
      </div>

      {goalMenu &&
        createPortal(
          <div
            role="menu"
            onMouseDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
            style={{ left: Math.min(goalMenu.x, vw - 150), top: Math.min(goalMenu.y, (typeof window === 'undefined' ? 800 : window.innerHeight) - 80) }}
            className={'fixed min-w-[132px] rounded-lg border border-line-strong bg-card p-1 shadow-[0_12px_36px_rgba(31,27,23,0.24)] ' + (embedded ? 'z-[90]' : 'z-[70]')}
          >
            <RevealMenuItem path={goalRevealPath(store, goalMenu.goalId)} onReveal={handleReveal} />
            <button
              type="button"
              role="menuitem"
              onClick={() => beginRenameGoal(goalMenu.goalId)}
              className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-[12px] text-ink transition hover:bg-line/60"
            >
              {t('Rename goal')}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const id = goalMenu.goalId
                setGoalMenu(null)
                setConfirmingGoalId(id)
              }}
              className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-[12px] text-rose-600 transition hover:bg-rose-500/10 dark:text-rose-400"
            >
              {t('Delete')}
            </button>
          </div>,
          document.body,
        )}

      {nodeMenu &&
        createPortal(
          <div
            role="menu"
            onMouseDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
            style={{ left: Math.min(nodeMenu.x, vw - 150), top: Math.min(nodeMenu.y, (typeof window === 'undefined' ? 800 : window.innerHeight) - 80) }}
            className={'fixed min-w-[132px] rounded-lg border border-line-strong bg-card p-1 shadow-[0_12px_36px_rgba(31,27,23,0.24)] ' + (embedded ? 'z-[90]' : 'z-[70]')}
          >
            <RevealMenuItem
              path={store.nodes[nodeMenu.nodeId] ? nodeRevealPath(store, store.nodes[nodeMenu.nodeId]) : null}
              onReveal={handleReveal}
            />
          </div>,
          document.body,
        )}
    </aside>
  )
}

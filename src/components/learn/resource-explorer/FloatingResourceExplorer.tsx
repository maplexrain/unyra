/**
 * Global floating resource explorer.
 *
 * Takes no layout: a draggable, resizable floating window; drag the header to move it, all four
 * edges and four corners resize. Two sections:
 * - top: global goal list (all goals flat, no hierarchy);
 * - bottom: the current goal's resource categories (study docs / super docs / test papers / notes /
 *   classroom / videos / workspace projects / files / static assets). The parent-child relation in
 *   the node universe does not show here — same-category resources are all siblings. The only
 *   exception is 'workspace project': it declares a real directory, whose files are only visible
 *   when expanded recursively by disk hierarchy.
 *
 * Width 300–400, default 400; height 30–70vh, default 60vh (see lib/appearance); when collapsed
 * it slides out toward the nearest side and fades, leaving no narrow rail.
 */
import { useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  File as FileIcon,
  FileImage,
  FileQuestion,
  Folder,
  FolderKanban,
  FolderTree,
  Globe,
  Layers,
  Move,
  Plus,
  Presentation,
  Trash2,
  Video,
} from 'lucide-react'
import type { LearnStore } from '../../../learn/types'
import type { NodeRecord, NodeKind } from '../../../learn/v4/types'
import type { TabRef } from '../../../learn/types'
import { getNodesByGoal } from '../../../learn/v4/selectors'
import { goalOfAgentPageInView } from '../../../learn/groups'
import { resolveProjectRoot, sortProjectEntries } from '../../../learn/v4/projectView'
import { resourceRel } from '../../../learn/static/location'
import { userAbsPath } from '../../../lib/storage'
import { native } from '../../../lib/native'
import { FileTypeIcon } from '../explorer/FileTypeIcon'
import { t } from '../../../i18n'
import { useFloatingExplorerSize } from './useFloatingExplorerSize'
import { goalRevealPath, nodeRevealPath, revealDiskPath } from './revealInFileManager'
import { RevealMenuItem } from './revealMenuItem'

type CategoryKey = NodeKind | 'static'

const CATEGORIES: Array<{
  key: CategoryKey
  label: string
  icon: typeof BookOpen
  color: string
}> = [
  { key: 'doc', label: 'Study document', icon: BookOpen, color: 'text-sky-500' },
  { key: 'superdoc', label: 'Super document', icon: Layers, color: 'text-violet-500' },
  { key: 'exam', label: 'Exam', icon: FileQuestion, color: 'text-rose-500' },
  { key: 'classroom', label: 'Classroom', icon: Presentation, color: 'text-emerald-500' },
  { key: 'video', label: 'Video', icon: Video, color: 'text-fuchsia-500' },
  { key: 'directory', label: 'Folder', icon: FolderKanban, color: 'text-orange-500' },
  { key: 'file', label: 'File', icon: FileIcon, color: 'text-slate-500' },
  { key: 'web', label: 'Web page', icon: Globe, color: 'text-indigo-500' },
  { key: 'static', label: 'Static resources', icon: FileImage, color: 'text-cyan-500' },
]

const CATEGORY_BY_KEY = Object.fromEntries(CATEGORIES.map((c) => [c.key, c])) as Record<
  CategoryKey,
  (typeof CATEGORIES)[number]
>

const NODE_ICON: Record<string, typeof BookOpen> = {
  doc: BookOpen,
  superdoc: Layers,
  exam: FileQuestion,
  classroom: Presentation,
  video: Video,
  directory: FolderKanban,
  file: FileIcon,
  web: Globe,
  group: Layers,
}

function nodeTitle(node: NodeRecord): string {
  return node.title.trim() || t('Untitled')
}

function sortNodes(list: NodeRecord[]): NodeRecord[] {
  return [...list].sort((a, b) => b.updatedAt - a.updatedAt || a.title.localeCompare(b.title, 'zh'))
}

/** A file node with a viewer still falls under 'super docs / classroom' here, not plain files. */
function categoryKeyOf(node: NodeRecord): CategoryKey {
  if (node.kind === 'file') {
    const file = node as NodeRecord<'file'>
    if (file.data.viewer) return file.data.viewer
  }
  return node.kind as CategoryKey
}

/** Map a node to its tab reference; project nodes have no tab, return null. */
function tabRefOf(node: NodeRecord): TabRef | null {
  const goalId = node.goalId
  switch (node.kind) {
    case 'doc':
      return { kind: 'teach', nodeId: node.id }
    case 'superdoc':
      return { kind: 'super', nodeId: node.id }
    case 'exam':
      return { kind: 'exam', nodeId: node.id }
    case 'classroom':
      return { kind: 'classroom', nodeId: node.id, goalId }
    case 'video':
      return { kind: 'video', nodeId: node.id, goalId }
    case 'web':
      // Web node: open the page it binds to (fileNodeId lets the tab write back title / favicon / screenshot).
      return {
        kind: 'web',
        url: (node.data as { url: string }).url,
        key: 'fn_' + node.id,
        fileNodeId: node.id,
        goalId,
      }
    case 'file': {
      const file = node.data as {
        fileKind?: 'local' | 'web'
        url: string
        viewer?: 'superdoc' | 'classroom'
      }
      if (file.viewer === 'superdoc') return { kind: 'super', nodeId: node.id }
      if (file.viewer === 'classroom') return { kind: 'classroom', nodeId: node.id, goalId }
      if (file.viewer === 'exam' || /\.exam\.xml$/i.test(file.url ?? '')) return { kind: 'exam', nodeId: node.id }
      return file.fileKind === 'local'
        ? { kind: 'local', path: file.url, title: node.title }
        : { kind: 'web', url: file.url, key: node.id }
    }
    default:
      return null
  }
}

function goalLabel(goal: LearnStore['goals'][number]): string {
  return goal.title.trim() || goal.question.trim() || t('Untitled goal')
}

function RowButton({
  depth = 0,
  icon,
  iconClass,
  label,
  hint,
  active,
  onClick,
  onContextMenu,
}: {
  depth?: number
  icon: React.ReactNode
  iconClass?: string
  label: string
  hint?: string
  active?: boolean
  onClick: () => void
  onContextMenu?: (e: React.MouseEvent) => void
}) {
  return (
    <button
      type="button"
      title={hint}
      onClick={onClick}
      onContextMenu={onContextMenu}
      style={{ paddingLeft: 8 + depth * 13 }}
      className={
        'flex w-full items-center gap-1.5 rounded-md py-[5px] pr-2 text-left text-[12px] transition ' +
        (active ? 'bg-line/65 font-medium text-ink-strong' : 'text-ink-soft hover:bg-line/40 hover:text-ink')
      }
    >
      <span className={'flex h-4 w-4 shrink-0 items-center justify-center ' + (iconClass || 'text-ink-faint')}>
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  )
}

/* ---------- Goal row: open + delete ---------- */

/**
 * A goal entry has one extra delete entry beyond a normal resource.
 *
 * The delete button cannot be nested inside RowButton (a button cannot wrap a button), so
 * 'open' and 'delete' are split into two side-by-side buttons on the same row; delete only
 * sends the request, and the real second confirmation is done by the host's DeleteConfirms.
 */
function GoalRow({
  goalId,
  label,
  hint,
  active,
  confirming,
  onOpen,
  onRequestDelete,
  onConfirmDelete,
  onContextMenu,
}: {
  goalId: string
  label: string
  hint: string
  active: boolean
  confirming: boolean
  onOpen: () => void
  onRequestDelete: () => void
  onConfirmDelete: () => void
  onContextMenu?: (e: ReactMouseEvent<HTMLButtonElement>) => void
}) {
  return (
    <div
      className={
        'flex w-full items-center rounded-md transition ' +
        (active ? 'bg-line/65' : 'hover:bg-line/40')
      }
    >
      <button
        type="button"
        title={hint}
        onClick={onOpen}
        onContextMenu={onContextMenu}
        style={{ paddingLeft: 8 }}
        className={
          'flex min-w-0 flex-1 items-center gap-1.5 rounded-md py-[5px] pr-1 text-left text-[12px] transition ' +
          (active ? 'font-medium text-ink-strong' : 'text-ink-soft hover:text-ink')
        }
      >
        <span className="flex h-4 w-4 shrink-0 items-center justify-center text-seal/80">
          <Folder size={13} />
        </span>
        <span className="min-w-0 flex-1 truncate">{label}</span>
      </button>
      {confirming ? (
        <button
          type="button"
          title={t('Click again to confirm deletion')}
          aria-label={t('Click again to confirm deletion')}
          data-goal-delete-confirm={goalId}
          onClick={onConfirmDelete}
          className="mr-1 flex h-5 shrink-0 items-center justify-center rounded-md bg-rose-500/15 px-1.5 text-[10px] font-medium text-rose-600 transition hover:bg-rose-500/25 dark:text-rose-400"
        >
          {t('Confirm deletion')}
        </button>
      ) : (
        <button
          type="button"
          title={t('Delete learning goal "{0}"', label)}
          aria-label={t('Delete learning goal "{0}"', label)}
          data-goal-delete={goalId}
          onClick={onRequestDelete}
          className="mr-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-ink-faint transition hover:bg-seal/10 hover:text-rose-500"
        >
          <Trash2 size={12} />
        </button>
      )}
    </div>
  )
}

/* ---------- Workspace items: recursive tree of the real directory ---------- */

type DirEntry = { name: string; isDirectory: boolean }

async function listProjectDir(root: string, dir: string): Promise<DirEntry[] | string> {
  try {
    const abs = root.replace(/[\\/]+$/, '') + (dir ? '/' + dir : '')
    const r = await native().projectFs({ op: 'list', roots: [root], path: abs })
    if (r.ok && r.op === 'list') {
      return sortProjectEntries(r.entries.map((e) => ({ name: e.name, isDirectory: e.isDirectory })))
    }
    return 'error' in r ? r.error : t('Failed to read')
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}

function ProjectDirContents({
  root,
  dir,
  depth,
  onOpenFile,
}: {
  root: string
  dir: string
  depth: number
  onOpenFile: (abs: string, name: string) => void
}) {
  const key = root + '\u0000' + dir
  const [loaded, setLoaded] = useState<{ key: string; entries: DirEntry[] | null; error: string | null }>({
    key: '',
    entries: null,
    error: null,
  })

  useEffect(() => {
    let alive = true
    void listProjectDir(root, dir).then((res) => {
      if (!alive) return
      if (typeof res === 'string') setLoaded({ key, entries: null, error: res })
      else setLoaded({ key, entries: res, error: null })
    })
    return () => {
      alive = false
    }
  }, [root, dir, key])

  const current = loaded.key === key ? loaded : null

  if (current?.error) {
    return <p className="px-2 py-1 text-[11px] leading-relaxed text-rose-500">{current.error}</p>
  }
  if (!current?.entries) return <p className="px-2 py-1 text-[11px] text-ink-faint">{t('Reading...')}</p>
  if (!current.entries.length) return <p className="px-2 py-1 text-[11px] text-ink-faint">{t('Empty directory')}</p>

  return (
    <>
      {current.entries.map((e) => {
        const child = dir ? dir + '/' + e.name : e.name
        if (e.isDirectory) {
          return (
            <ProjectDirBranch
              key={child}
              root={root}
              dir={child}
              name={e.name}
              depth={depth}
              onOpenFile={onOpenFile}
            />
          )
        }
        return (
          <RowButton
            key={child}
            depth={depth}
            icon={<FileTypeIcon name={e.name} />}
            label={e.name}
            hint={root.replace(/[\\/]+$/, '') + '/' + child}
            onClick={() => onOpenFile(root.replace(/[\\/]+$/, '') + '/' + child, e.name)}
          />
        )
      })}
    </>
  )
}

function ProjectDirBranch({
  root,
  dir,
  name,
  depth,
  onOpenFile,
}: {
  root: string
  dir: string
  name: string
  depth: number
  onOpenFile: (abs: string, name: string) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <RowButton
        depth={depth}
        icon={<ChevronRight size={12} className={open ? 'rotate-90 transition-transform' : 'transition-transform'} />}
        iconClass="text-orange-500"
        label={name}
        hint={root.replace(/[\\/]+$/, '') + '/' + dir}
        onClick={() => setOpen((v) => !v)}
      />
      {open && (
        <ProjectDirContents root={root} dir={dir} depth={depth + 1} onOpenFile={onOpenFile} />
      )}
    </>
  )
}

function ProjectItem({
  store,
  node,
  onOpenFile,
  onContextMenu,
}: {
  store: LearnStore
  node: NodeRecord<'directory'>
  onOpenFile: (abs: string, name: string) => void
  onContextMenu?: (e: ReactMouseEvent) => void
}) {
  const [open, setOpen] = useState(false)
  const entity = { ...node.data, id: node.id, title: node.title, goalId: node.goalId }
  const root = resolveProjectRoot(store, entity as never)
  return (
    <>
      <RowButton
        icon={<FolderKanban size={13} />}
        iconClass="text-orange-500"
        label={nodeTitle(node)}
        hint={node.data.path || t('This directory has no declared path yet')}
        onClick={() => setOpen((v) => !v)}
        onContextMenu={onContextMenu}
      />
      {open &&
        (root ? (
          <ProjectDirContents root={root} dir="" depth={1} onOpenFile={onOpenFile} />
        ) : (
          <p className="px-3 py-1 text-[11px] leading-relaxed text-ink-faint">
            {t('Could not resolve directory path: check that it exists')}
          </p>
        ))}
    </>
  )
}

/* ---------- Category section ---------- */

function Category({
  label,
  count,
  icon,
  color,
  children,
}: {
  label: string
  count: number
  icon: React.ReactNode
  color: string
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(true)
  // Empty categories take no space; with only one entry, show that row directly instead of wrapping a 'category group' layer
  if (count === 0) return null
  if (count === 1) return <div className="pb-0.5">{children}</div>
  return (
    <div className="mb-0.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[11px] font-semibold text-ink-soft transition hover:bg-line/40 hover:text-ink"
      >
        <ChevronRight
          size={11}
          className={
            'transition-transform duration-200 ' + (open ? 'rotate-90' : '')
          }
        />
        <span className={'flex h-4 w-4 items-center justify-center ' + color}>{icon}</span>
        <span className="flex-1">{t(label)}</span>
        <span className="rounded-full bg-line/55 px-1.5 py-0.5 text-[9.5px] font-medium tabular-nums text-ink-faint">
          {count}
        </span>
      </button>
      <div className={'moji-fold' + (open ? ' moji-fold-open' : '')} aria-hidden={!open}>
        <div className="min-h-0 overflow-hidden">
          <div className="pb-1 pl-2">{children}</div>
        </div>
      </div>
    </div>
  )
}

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
  const nodes = useMemo(
    () => (currentGoalId ? sortNodes(getNodesByGoal(store, currentGoalId)) : []),
    [store, currentGoalId],
  )
  const byKind = useMemo(() => {
    const out = new Map<CategoryKey, NodeRecord[]>()
    for (const node of nodes) {
      const key = categoryKeyOf(node)
      const list = out.get(key)
      if (list) list.push(node)
      else out.set(key, [node])
    }
    return out
  }, [nodes])
  const statics = currentGoalId ? (store.resources?.[currentGoalId] ?? []) : []
  /** Goal row context menu and inline rename: the menu only stores coordinates and goal id; renaming happens inline */
  const [goalMenu, setGoalMenu] = useState<{ x: number; y: number; goalId: string } | null>(null)
  /** Node row context menu: only coordinates and node id; the reveal path resolves on render */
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

  const openNode = (node: NodeRecord) => {
    const ref = tabRefOf(node)
    if (ref) (onPreviewTab ?? onOpenTab)(ref)
  }

  const openProjectFile = (abs: string, name: string) => {
    (onPreviewTab ?? onOpenTab)({ kind: 'local', path: abs, title: name })
  }

  const openStatic = (rel: string | null, name: string) => {
    const abs = rel ? userAbsPath(rel) : null
    if (!abs) {
      onToast?.(t('This static resource has no path on disk yet'))
      return
    }
    (onPreviewTab ?? onOpenTab)({ kind: 'local', path: abs, title: name })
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

      {/* Top: global goals */}
      <section className="flex min-h-0 flex-col border-b border-line/70" style={{ flex: '0 0 34%' }}>
        <div className="flex shrink-0 items-center justify-between px-3 py-2">
          <span className="text-[11px] font-semibold text-ink-soft">{t('Learning goals')}</span>
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] tabular-nums text-ink-faint">{store.goals.length}</span>
            <button
              type="button"
              title={t('New learning goal')}
              onClick={onNewGoal}
              className="flex items-center gap-0.5 rounded-md px-1.5 py-1 text-[10px] font-medium text-seal transition hover:bg-seal/10"
            >
              <Plus size={11} />
              {t('New')}
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
          {store.goals.length === 0 ? (
            <p className="px-2 py-1 text-[11px] text-ink-faint">{t('No learning goals yet')}</p>
          ) : (
            store.goals.map((goal) =>
              editingGoalId === goal.id ? (
                <div key={goal.id} className="flex items-center gap-1.5 px-2 py-1">
                  <Folder size={13} className="shrink-0 text-seal/80" />
                  <input
                    autoFocus
                    value={goalDraft}
                    onChange={(e) => setGoalDraft(e.target.value)}
                    onBlur={commitRenameGoal}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        commitRenameGoal()
                      } else if (e.key === 'Escape') {
                        e.preventDefault()
                        setEditingGoalId(null)
                      }
                    }}
                    maxLength={120}
                    className="min-w-0 flex-1 rounded border border-seal/45 bg-transparent px-1.5 py-0.5 text-[12px] text-ink-strong outline-none focus:border-seal"
                  />
                </div>
              ) : (
                <GoalRow
                  key={goal.id}
                  goalId={goal.id}
                  label={goalLabel(goal)}
                  hint={t('Switch to "{0}" (right-click: rename / delete)', goalLabel(goal))}
                  /*
                   * Highlighting only recognizes activeGoalId. currentGoalId carries the `?? goals[0]`
                   * fallback; using it to judge highlight would, when the current goal is empty
                   * (e.g. just closed some goal's whole tab group), light up the first goal out of
                   * nowhere — the agent page has no goal there, yet the explorer shows one highlighted.
                   */
                  active={goal.id === activeGoalId}
                  confirming={confirmingGoalId === goal.id}
                  onOpen={() => {
                    setConfirmingGoalId(null)
                    onOpenGoal(goal.id)
                  }}
                  onRequestDelete={() => setConfirmingGoalId(goal.id)}
                  onConfirmDelete={() => {
                    setConfirmingGoalId(null)
                    onDeleteGoal?.(goal.id)
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    setConfirmingGoalId(null)
                    setGoalMenu({ x: e.clientX, y: e.clientY, goalId: goal.id })
                  }}
                />
              ),
            )
          )}
        </div>
      </section>

      {/* Bottom: current goal resources */}
      <section className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-2 px-3 py-2">
          <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-ink-soft">
            {currentGoal ? goalLabel(currentGoal) : t('Current goal')}
          </span>
          <span className="text-[10px] tabular-nums text-ink-faint">{nodes.length + statics.length}</span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3">
          {!currentGoalId ? (
            <p className="px-2 py-1 text-[11px] text-ink-faint">{t('Create a learning goal first')}</p>
          ) : (
            CATEGORIES.map((cat) => {
              const list = byKind.get(cat.key) ?? []
              const count = cat.key === 'static' ? statics.length : list.length
              const Icon = cat.icon
              return (
                <Category
                  key={cat.key}
                  label={cat.label}
                  count={count}
                  icon={<Icon size={12} />}
                  color={cat.color}
                >
                  {cat.key === 'static'
                    ? statics.map((res) => (
                        <RowButton
                          key={res.uuid}
                          icon={
                            res.ext && /^(png|jpg|jpeg|webp|gif|svg|bmp)$/i.test(res.ext) ? (
                              <FileImage size={13} />
                            ) : (
                              <FileTypeIcon name={res.name + (res.ext ? '.' + res.ext : '')} />
                            )
                          }
                          iconClass="text-cyan-500"
                          label={res.name}
                          hint={res.description || res.name}
                          onClick={() => openStatic(resourceRel(store, currentGoalId, res), res.name)}
                        />
                      ))
                    : list.map((node) =>
                        node.kind === 'directory' ? (
                          <ProjectItem
                            key={node.id}
                            store={store}
                            node={node as NodeRecord<'directory'>}
                            onOpenFile={openProjectFile}
                            onContextMenu={(e) => {
                              e.preventDefault()
                              setNodeMenu({ x: e.clientX, y: e.clientY, nodeId: node.id })
                            }}
                          />
                        ) : (
                          <RowButton
                            key={node.id}
                            icon={(() => {
                              const key = categoryKeyOf(node)
                              const NIcon = NODE_ICON[key] ?? FileIcon
                              return <NIcon size={13} />
                            })()}
                            iconClass={CATEGORY_BY_KEY[categoryKeyOf(node)]?.color}
                            label={nodeTitle(node)}
                            hint={nodeTitle(node)}
                            onClick={() => openNode(node)}
                            onContextMenu={(e) => {
                              e.preventDefault()
                              setNodeMenu({ x: e.clientX, y: e.clientY, nodeId: node.id })
                            }}
                          />
                        ),
                      )}
                </Category>
              )
            })
          )}
        </div>
      </section>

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

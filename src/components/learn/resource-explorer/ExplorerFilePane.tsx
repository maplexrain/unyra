/**
 * Right content pane of the resource explorer: the selected goal's resources as a Windows-style
 * icon grid, grouped by resource category.
 *
 * Categories keep their existing folding behavior (single-item categories render their tile
 * without a heading). Tiles show a large type icon with the name underneath and open on click.
 * Workspace directory nodes still expand in place to show their on-disk children as nested
 * grids.
 */
import { useEffect, useMemo, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from 'react'
import {
  BookOpen,
  ChevronRight,
  File as FileIcon,
  FileImage,
  FileQuestion,
  Folder,
  FolderOpen,
  Globe,
  Layers,
  Presentation,
  Video,
} from 'lucide-react'
import type { LearnStore, TabRef } from '../../../learn/types'
import type { NodeRecord, NodeKind } from '../../../learn/v4/types'
import { getNodesByGoal } from '../../../learn/v4/selectors'
import { resolveProjectRoot, sortProjectEntries } from '../../../learn/v4/projectView'
import { resourceRel } from '../../../learn/static/location'
import { userAbsPath } from '../../../lib/storage'
import { native } from '../../../lib/native'
import { FileTypeIcon } from '../explorer/FileTypeIcon'
import { t } from '../../../i18n'
import { goalLabel } from './ExplorerGoalsSidebar'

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
  { key: 'directory', label: 'Folder', icon: Folder, color: 'text-amber-500' },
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
  directory: Folder,
  file: FileIcon,
  web: Globe,
  group: Layers,
}

const GRID_STYLE: CSSProperties = {
  gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))',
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

function fileNameOfNode(node: NodeRecord): string {
  if (node.kind === 'file') {
    const url = (node.data as { url?: string }).url ?? ''
    const base = url.replace(/[?#].*$/, '').split(/[\\/]/).pop() ?? ''
    if (base) return base
  }
  return nodeTitle(node)
}

function NodeTileIcon({ node }: { node: NodeRecord }) {
  const key = categoryKeyOf(node)
  if (key === 'file') {
    return <FileTypeIcon name={fileNameOfNode(node)} size={40} />
  }
  const Icon = NODE_ICON[key] ?? FileIcon
  return (
    <Icon
      size={40}
      strokeWidth={1.4}
      className={CATEGORY_BY_KEY[key]?.color ?? 'text-ink-faint'}
    />
  )
}

/* ---------- Tile ---------- */

function ExplorerTile({
  itemId,
  kind,
  label,
  hint,
  icon,
  onClick,
  onContextMenu,
}: {
  itemId: string
  kind: string
  label: string
  hint: string
  icon: React.ReactNode
  onClick: () => void
  onContextMenu?: (e: ReactMouseEvent) => void
}) {
  return (
    <button
      type="button"
      title={hint}
      data-explorer-item={itemId}
      data-explorer-kind={kind}
      onClick={onClick}
      onContextMenu={onContextMenu}
      className="group flex w-full min-w-0 flex-col items-center gap-1.5 rounded-lg px-1.5 pb-2 pt-2 text-center transition-colors hover:bg-line/45 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-seal/45 active:bg-line/65"
    >
      <span className="flex h-11 w-12 items-center justify-center">{icon}</span>
      <span className="line-clamp-2 w-full break-words text-[11.5px] leading-[1.35] text-ink-soft transition-colors group-hover:text-ink-strong">
        {label}
      </span>
    </button>
  )
}

/* ---------- Workspace items: recursive grids of the real directory ---------- */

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
  onOpenFile,
}: {
  root: string
  dir: string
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
    <div
      data-explorer-grid="directory"
      className="grid items-start gap-x-1 gap-y-1.5 px-1 pb-1 pt-1"
      style={GRID_STYLE}
    >
      {current.entries.map((e) => {
        const child = dir ? dir + '/' + e.name : e.name
        if (e.isDirectory) {
          return (
            <ProjectDirBranch
              key={child}
              root={root}
              dir={child}
              name={e.name}
              onOpenFile={onOpenFile}
            />
          )
        }
        const abs = root.replace(/[\\/]+$/, '') + '/' + child
        return (
          <ExplorerTile
            key={child}
            itemId={child}
            kind="disk-file"
            icon={<FileTypeIcon name={e.name} size={36} />}
            label={e.name}
            hint={abs}
            onClick={() => onOpenFile(abs, e.name)}
          />
        )
      })}
    </div>
  )
}

function ProjectDirBranch({
  root,
  dir,
  name,
  onOpenFile,
}: {
  root: string
  dir: string
  name: string
  onOpenFile: (abs: string, name: string) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <ExplorerTile
        itemId={root + '/' + dir}
        kind="disk-directory"
        icon={
          open ? (
            <FolderOpen size={40} strokeWidth={1.4} className="fill-amber-400/25 text-amber-500" />
          ) : (
            <Folder size={40} strokeWidth={1.4} className="fill-amber-400/25 text-amber-500" />
          )
        }
        label={name}
        hint={root.replace(/[\\/]+$/, '') + '/' + dir}
        onClick={() => setOpen((v) => !v)}
      />
      {open && (
        <div className="col-span-full ml-2 border-l border-line/60 pl-2">
          <ProjectDirContents root={root} dir={dir} onOpenFile={onOpenFile} />
        </div>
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
      <ExplorerTile
        itemId={node.id}
        kind="directory"
        icon={
          open ? (
            <FolderOpen size={40} strokeWidth={1.4} className="fill-amber-400/25 text-amber-500" />
          ) : (
            <Folder size={40} strokeWidth={1.4} className="fill-amber-400/25 text-amber-500" />
          )
        }
        label={nodeTitle(node)}
        hint={node.data.path || t('This directory has no declared path yet')}
        onClick={() => setOpen((v) => !v)}
        onContextMenu={onContextMenu}
      />
      {open && (
        <div
          data-explorer-dir-content={node.id}
          className="col-span-full rounded-lg bg-paper/45 px-1.5 pb-1.5"
        >
          {root ? (
            <ProjectDirContents root={root} dir="" onOpenFile={onOpenFile} />
          ) : (
            <p className="px-2 py-1 text-[11px] leading-relaxed text-ink-faint">
              {t('Could not resolve directory path: check that it exists')}
            </p>
          )}
        </div>
      )}
    </>
  )
}

/* ---------- Category section ---------- */

function Category({
  gridKey,
  label,
  count,
  icon,
  color,
  children,
}: {
  gridKey: string
  label: string
  count: number
  icon: React.ReactNode
  color: string
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(true)
  // Empty categories take no space; with only one entry, show that tile directly instead of wrapping a 'category group' layer
  if (count === 0) return null
  const grid = (
    <div
      data-explorer-grid={gridKey}
      className="grid items-start gap-x-1 gap-y-2 px-2 pb-2 pt-1.5"
      style={GRID_STYLE}
    >
      {children}
    </div>
  )
  if (count === 1) return grid
  return (
    <section className="mb-0.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-[11px] font-semibold text-ink-soft transition hover:bg-line/40 hover:text-ink"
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
        <div className="min-h-0 overflow-hidden">{grid}</div>
      </div>
    </section>
  )
}

export interface ExplorerFilePaneProps {
  store: LearnStore
  goalId: string | null
  goal: LearnStore['goals'][number] | null
  onOpenTab: (ref: TabRef) => void
  onPreviewTab?: (ref: TabRef) => void
  onToast?: (msg: string) => void
  onNodeContextMenu?: (e: ReactMouseEvent, nodeId: string) => void
}

export default function ExplorerFilePane({
  store,
  goalId,
  goal,
  onOpenTab,
  onPreviewTab,
  onToast,
  onNodeContextMenu,
}: ExplorerFilePaneProps) {
  const nodes = useMemo(
    () => (goalId ? sortNodes(getNodesByGoal(store, goalId)) : []),
    [store, goalId],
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
  const statics = goalId ? (store.resources?.[goalId] ?? []) : []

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

  return (
    <section data-explorer-files="" className="flex min-h-0 min-w-0 flex-1 flex-col bg-card/20">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line/60 px-4">
        <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-ink-strong">
          {goal ? goalLabel(goal) : t('Current goal')}
        </span>
        <span className="shrink-0 text-[10px] tabular-nums text-ink-faint">
          {nodes.length + statics.length}
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1 py-2">
        {!goalId ? (
          <p className="px-3 py-1 text-[11px] text-ink-faint">{t('Create a learning goal first')}</p>
        ) : (
          CATEGORIES.map((cat) => {
            const list = byKind.get(cat.key) ?? []
            const count = cat.key === 'static' ? statics.length : list.length
            const Icon = cat.icon
            return (
              <Category
                key={cat.key}
                gridKey={cat.key}
                label={cat.label}
                count={count}
                icon={<Icon size={12} />}
                color={cat.color}
              >
                {cat.key === 'static'
                  ? statics.map((res) => (
                      <ExplorerTile
                        key={res.uuid}
                        itemId={res.uuid}
                        kind="static"
                        icon={
                          res.ext && /^(png|jpg|jpeg|webp|gif|svg|bmp)$/i.test(res.ext) ? (
                            <FileImage size={40} className="text-cyan-500" />
                          ) : (
                            <FileTypeIcon name={res.name + (res.ext ? '.' + res.ext : '')} size={40} />
                          )
                        }
                        label={res.name}
                        hint={res.description || res.name}
                        onClick={() => openStatic(resourceRel(store, goalId, res), res.name)}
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
                            onNodeContextMenu?.(e, node.id)
                          }}
                        />
                      ) : (
                        <ExplorerTile
                          key={node.id}
                          itemId={node.id}
                          kind={categoryKeyOf(node)}
                          icon={<NodeTileIcon node={node} />}
                          label={nodeTitle(node)}
                          hint={nodeTitle(node)}
                          onClick={() => openNode(node)}
                          onContextMenu={(e) => {
                            e.preventDefault()
                            onNodeContextMenu?.(e, node.id)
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
  )
}

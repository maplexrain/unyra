/**
 * 全局浮动资源管理器。
 *
 * 不占布局：一个可拖动、可缩放的浮窗，拖 header 挪位置，四条边与四角都能改尺寸。
 * 上下两块：
 * - 上：全局目标列表（所有目标平铺，不分层级）；
 * - 下：当前目标的资源分类（教学文档 / 超级文档 / 试卷 / 笔记 / 课堂 / 视频 /
 *   工作区项目 / 文件 / 静态资源）。节点宇宙里的父子关系在这里不参与展示——
 *   同类的资源一律平级。唯一的例外是「工作区项目」：它声明的是真实目录，
 *   按磁盘层级递归展开才看得见里面的文件。
 *
 * 宽度 300~400、默认 400；高度 30~70vh、默认 60vh（见 lib/appearance）；
 * 收起时朝最近的一侧滑出并淡出，不再留窄轨。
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

type CategoryKey = NodeKind | 'static'

const CATEGORIES: Array<{
  key: CategoryKey
  label: string
  icon: typeof BookOpen
  color: string
}> = [
  { key: 'doc', label: '教学文档', icon: BookOpen, color: 'text-sky-500' },
  { key: 'superdoc', label: '超级文档', icon: Layers, color: 'text-violet-500' },
  { key: 'exam', label: '试卷', icon: FileQuestion, color: 'text-rose-500' },
  { key: 'classroom', label: '课堂', icon: Presentation, color: 'text-emerald-500' },
  { key: 'video', label: '视频', icon: Video, color: 'text-fuchsia-500' },
  { key: 'directory', label: '目录', icon: FolderKanban, color: 'text-orange-500' },
  { key: 'file', label: '文件', icon: FileIcon, color: 'text-slate-500' },
  { key: 'web', label: '网页', icon: Globe, color: 'text-indigo-500' },
  { key: 'static', label: '静态资源', icon: FileImage, color: 'text-cyan-500' },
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
  return node.title.trim() || t('未命名')
}

function sortNodes(list: NodeRecord[]): NodeRecord[] {
  return [...list].sort((a, b) => b.updatedAt - a.updatedAt || a.title.localeCompare(b.title, 'zh'))
}

/** 文件节点带 viewer 时在资源管理器里仍归入「超级文档 / 课堂」分类，而不是普通文件 */
function categoryKeyOf(node: NodeRecord): CategoryKey {
  if (node.kind === 'file') {
    const file = node as NodeRecord<'file'>
    if (file.data.viewer) return file.data.viewer
  }
  return node.kind as CategoryKey
}

/** 把节点翻成页签引用；项目节点没有页签，返回 null */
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
      // 网页节点：打开它绑定的那一页（fileNodeId 让页签回写标题/favicon/截图）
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
      return file.fileKind === 'local'
        ? { kind: 'local', path: file.url, title: node.title }
        : { kind: 'web', url: file.url, key: node.id }
    }
    default:
      return null
  }
}

function goalLabel(goal: LearnStore['goals'][number]): string {
  return goal.title.trim() || goal.question.trim() || t('未命名目标')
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

/* ---------- 目标行：打开 + 删除 ---------- */

/**
 * 目标项比普通资源多一个删除入口。
 *
 * 删除按钮不能嵌在 RowButton 里面（button 不能套 button），所以这里把「打开」
 * 与「删除」拆成同一行的两个并列按钮；删除只负责发出请求，真正的二次确认
 * 由宿主的 DeleteConfirms 完成。
 */
function GoalRow({
  goalId,
  label,
  hint,
  active,
  onOpen,
  onDelete,
  onContextMenu,
}: {
  goalId: string
  label: string
  hint: string
  active: boolean
  onOpen: () => void
  onDelete: () => void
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
      <button
        type="button"
        title={t('删除学习目标「{0}」', label)}
        aria-label={t('删除学习目标「{0}」', label)}
        data-goal-delete={goalId}
        onClick={onDelete}
        className="mr-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-ink-faint transition hover:bg-seal/10 hover:text-rose-500"
      >
        <Trash2 size={12} />
      </button>
    </div>
  )
}

/* ---------- 工作区项目：真实目录的递归树 ---------- */

type DirEntry = { name: string; isDirectory: boolean }

async function listProjectDir(root: string, dir: string): Promise<DirEntry[] | string> {
  try {
    const abs = root.replace(/[\\/]+$/, '') + (dir ? '/' + dir : '')
    const r = await native().projectFs({ op: 'list', roots: [root], path: abs })
    if (r.ok && r.op === 'list') {
      return sortProjectEntries(r.entries.map((e) => ({ name: e.name, isDirectory: e.isDirectory })))
    }
    return 'error' in r ? r.error : t('读取失败')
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
  if (!current?.entries) return <p className="px-2 py-1 text-[11px] text-ink-faint">{t('读取中…')}</p>
  if (!current.entries.length) return <p className="px-2 py-1 text-[11px] text-ink-faint">{t('空目录')}</p>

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
}: {
  store: LearnStore
  node: NodeRecord<'directory'>
  onOpenFile: (abs: string, name: string) => void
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
        hint={node.data.path || t('目录还没有声明路径')}
        onClick={() => setOpen((v) => !v)}
      />
      {open &&
        (root ? (
          <ProjectDirContents root={root} dir="" depth={1} onOpenFile={onOpenFile} />
        ) : (
          <p className="px-3 py-1 text-[11px] leading-relaxed text-ink-faint">
            {t('目录路径解析不出来：检查声明的目录是否存在')}
          </p>
        ))}
    </>
  )
}

/* ---------- 分类区 ---------- */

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
  // 空分类不占地方；只有一项时直接显示那一行，不再套一层「分类夹」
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
  /** 学习目标右键菜单：就地重命名（空标题会被忽略） */
  onRenameGoal?: (goalId: string, title: string) => void
  /** 学习目标删除（右键或行内删除按钮）：由上层弹二次确认，不在这里动手 */
  onDeleteGoal?: (goalId: string) => void
  onOpenGoal: (goalId: string) => void
  onOpenTab: (ref: TabRef) => void
  /** 活动页签入口（预览）：资源管理器单击时用，落成可被下一枚预览顶掉的页签 */
  onPreviewTab?: (ref: TabRef) => void
  onToast?: (msg: string) => void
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
   * 「当前目标」的读口径要和智能体页一致：智能体页签里显示哪一段会话，由**页签自己绑定的
 * 目标**决定（AgentTeamPage → AgentSlot 的 tabGoalId），而 activeGoalId 是顶栏 / 资源管理器
 * 的判据。写入口已经对齐（打开、激活、关闭落点都会把 activeGoalId 带过去，见 goalToFollow），
 * 这里再加一层读时兜底：眼前这屏是某个目标的智能体页，就以它为准——否则两条口径一旦错开，
 * 用户看到的就是「页面在聊 a 的会话，资源管理器却亮着 b」。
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
  /** 目标行右键菜单与就地重命名：菜单只存坐标与目标 id，改名在行内完成 */
  const [goalMenu, setGoalMenu] = useState<{ x: number; y: number; goalId: string } | null>(null)
  const [editingGoalId, setEditingGoalId] = useState<string | null>(null)
  const [goalDraft, setGoalDraft] = useState('')

  useEffect(() => {
    if (!goalMenu) return
    const dismiss = () => setGoalMenu(null)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss()
    }
    window.addEventListener('mousedown', dismiss)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', dismiss)
      window.removeEventListener('keydown', onKey)
    }
  }, [goalMenu])

  const beginRenameGoal = (goalId: string) => {
    const goal = store.goals.find((g) => g.id === goalId)
    if (!goal) return
    setGoalDraft(goal.title || goal.question || '')
    setEditingGoalId(goalId)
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
      onToast?.(t('这条静态资源还没有落盘路径'))
      return
    }
    (onPreviewTab ?? onOpenTab)({ kind: 'local', path: abs, title: name })
  }

  if (!open) return null

  const vw = typeof window === 'undefined' ? 1280 : window.innerWidth
  const center = pos.x + width / 2
  // 收起 / 弹出都朝离窗口中心更近的那一侧滑；方向交给 CSS 变量，两段关键帧共用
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
      aria-label={t('资源管理器')}
      data-resource-explorer={closing ? 'closing' : 'expanded'}
      style={panelStyle}
      className="fixed z-40 flex flex-col overflow-hidden rounded-xl border border-line-strong bg-card/95 shadow-[0_18px_60px_rgba(31,27,23,0.24)] backdrop-blur"
    >
      {/* 四边 */}
      <div
        role="separator"
        aria-orientation="vertical"
        title={t('拖动调整资源管理器宽度')}
        onPointerDown={onEdgeDown('e')}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="absolute bottom-3 right-0 top-3 z-10 w-1.5 cursor-col-resize bg-transparent transition hover:bg-seal/25"
      />
      <div
        role="separator"
        aria-orientation="vertical"
        title={t('拖动调整资源管理器宽度')}
        onPointerDown={onEdgeDown('w')}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="absolute bottom-3 left-0 top-3 z-10 w-1.5 cursor-col-resize bg-transparent transition hover:bg-seal/25"
      />
      <div
        role="separator"
        aria-orientation="horizontal"
        title={t('拖动调整资源管理器高度')}
        onPointerDown={onEdgeDown('s')}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="absolute bottom-0 left-3 right-3 z-10 h-1.5 cursor-row-resize bg-transparent transition hover:bg-seal/25"
      />
      <div
        role="separator"
        aria-orientation="horizontal"
        title={t('拖动调整资源管理器高度')}
        onPointerDown={onEdgeDown('n')}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="absolute left-3 right-3 top-0 z-10 h-1.5 cursor-row-resize bg-transparent transition hover:bg-seal/25"
      />
      {/* 四角：盖在边线上，优先接管斜向缩放 */}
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
          aria-label={t('拖动调整资源管理器尺寸')}
          title={t('拖动调整资源管理器尺寸')}
          onPointerDown={onEdgeDown(edge)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          className={'absolute z-20 h-3 w-3 ' + cls}
        />
      ))}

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
          {t('资源管理器')}
        </span>
        <button
          type="button"
          title={t('收起资源管理器')}
          onClick={onCollapse}
          className="flex h-6 w-6 items-center justify-center rounded-md text-ink-faint transition hover:bg-line/60 hover:text-ink"
        >
          <ChevronLeft size={14} />
        </button>
      </header>

      {/* 上：全局目标 */}
      <section className="flex min-h-0 flex-col border-b border-line/70" style={{ flex: '0 0 34%' }}>
        <div className="flex shrink-0 items-center justify-between px-3 py-2">
          <span className="text-[11px] font-semibold text-ink-soft">{t('学习目标')}</span>
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] tabular-nums text-ink-faint">{store.goals.length}</span>
            <button
              type="button"
              title={t('新建学习目标')}
              onClick={onNewGoal}
              className="flex items-center gap-0.5 rounded-md px-1.5 py-1 text-[10px] font-medium text-seal transition hover:bg-seal/10"
            >
              <Plus size={11} />
              {t('新建')}
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
          {store.goals.length === 0 ? (
            <p className="px-2 py-1 text-[11px] text-ink-faint">{t('还没有学习目标')}</p>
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
                  hint={t('切换到「{0}」（右键：重命名 / 删除）', goalLabel(goal))}
                  /*
                   * 高亮只认 activeGoalId。currentGoalId 带着 `?? goals[0]` 的兜底，
                   * 用它判高亮会在「当前目标已空」（例如刚把某个目标的页签整组关掉）时
                   * 凭空点亮第一个目标——智能体页面那边没有任何目标，资源管理器却亮着一个。
                   */
                  active={goal.id === activeGoalId}
                  onOpen={() => onOpenGoal(goal.id)}
                  onDelete={() => onDeleteGoal?.(goal.id)}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    setGoalMenu({ x: e.clientX, y: e.clientY, goalId: goal.id })
                  }}
                />
              ),
            )
          )}
        </div>
      </section>

      {/* 下：当前目标资源 */}
      <section className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-2 px-3 py-2">
          <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-ink-soft">
            {currentGoal ? goalLabel(currentGoal) : t('当前目标')}
          </span>
          <span className="text-[10px] tabular-nums text-ink-faint">{nodes.length + statics.length}</span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3">
          {!currentGoalId ? (
            <p className="px-2 py-1 text-[11px] text-ink-faint">{t('先创建一个学习目标')}</p>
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
            className="fixed z-[70] min-w-[132px] rounded-lg border border-line-strong bg-card p-1 shadow-[0_12px_36px_rgba(31,27,23,0.24)]"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => beginRenameGoal(goalMenu.goalId)}
              className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-[12px] text-ink transition hover:bg-line/60"
            >
              {t('重命名')}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const id = goalMenu.goalId
                setGoalMenu(null)
                onDeleteGoal?.(id)
              }}
              className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-[12px] text-rose-600 transition hover:bg-rose-500/10 dark:text-rose-400"
            >
              {t('删除')}
            </button>
          </div>,
          document.body,
        )}
    </aside>
  )
}

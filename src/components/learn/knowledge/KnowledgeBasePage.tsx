/**
 * 知识库页：当前学习目标里**所有注解**的阅览台。
 *
 * 从「注解统一入知识库」起，注解正文不再挂在节点上：节点只留 annotationIds，
 * 条目本身（含来源节点快照）住在 store.knowledge[goalId]。所以节点删了、源文件
 * 搬走了，这里仍然看得到——这正是这一页存在的意义。
 *
 * 布局只做一件事：左侧是按类型筛选的**词条文档流**（逗号连成一段，点词条即选中），
 * 右侧是当前条目的完整详情。不铺统计卡，也不做「按来源 / 最近更新」的第二套导航——
 * 那段词流本身就是导航。
 */
import { Fragment, useMemo, useState } from 'react'
import { BookOpen, ExternalLink, FileText, Highlighter, Library, MessageSquare, Search, Trash2, X } from 'lucide-react'
import type { Annotation } from '../../../learn/types/node'
import type { GoalKnowledgeItem } from '../../../learn/types/knowledge'
import type { LearnStore } from '../../../learn/types'
import { renderNote } from '../../../lib/markdown'
import MarkdownView from '../../MarkdownView'
import { t } from '../../../i18n'

type Category = 'understand' | 'note' | 'mark'
type Filter = 'all' | Category

interface KnowledgeBasePageProps {
  store: LearnStore
  goalId: string | null
  /** 删除一条知识：由宿主落库，并同步摘掉原文节点的注解索引 */
  onDelete?: (item: GoalKnowledgeItem) => void
  /** 打开来源节点并定位到这条注解 */
  onLocate?: (item: GoalKnowledgeItem) => void
}

interface Entry {
  item: GoalKnowledgeItem
  annotation: Annotation
  category: Category
}

const CATEGORY_LABEL: Record<Category, string> = {
  understand: '了解',
  note: '注解',
  mark: '标记',
}

const CATEGORY_TONE: Record<Category, string> = {
  understand: 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
  note: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  mark: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
}

const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'understand', label: '了解' },
  { key: 'note', label: '注解' },
  { key: 'mark', label: '标记' },
]

function categoryOf(annotation: Annotation): Category {
  const kind = annotation.kind ?? 'understand'
  if (kind === 'understand') return 'understand'
  // PDF 与正文共用同一套形状：kind='note' 且 body 为空串 = 纯标记
  return annotation.body.trim() ? 'note' : 'mark'
}

function CategoryGlyph({ category, size = 13, className = '' }: { category: Category; size?: number; className?: string }) {
  if (category === 'understand') return <BookOpen size={size} className={className} />
  if (category === 'note') return <MessageSquare size={size} className={className} />
  return <Highlighter size={size} className={className} />
}

function flowLabel(annotation: Annotation): string {
  const raw = annotation.term.replace(/\s+/g, ' ').trim()
  if (!raw) return t('（未命名词条）')
  if (raw.length <= 12) return raw
  return `${raw.slice(0, 12).replace(/[，,、；;：:\s]+$/, '')}…`
}

function longDate(ts: number): string {
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function anchorLabel(annotation: Annotation): string | null {
  const anchor = annotation.anchor
  if (!anchor) return null
  if (anchor.type === 'pdf') return t('PDF 第 {0} 页', anchor.pageNum)
  if (anchor.type === 'doc') return t('文档第 {0}–{1} 字', anchor.start, anchor.end)
  if (anchor.type === 'web') return t('网页第 {0}–{1} 字', anchor.start, anchor.end)
  return t('全文词条')
}

function EmptyDetail({
  hasEntries,
  filteredOut,
  searching,
}: {
  hasEntries: boolean
  filteredOut: boolean
  searching: boolean
}) {
  const title = searching
    ? t('没有找到匹配的词条')
    : filteredOut
      ? t('这个分类下没有条目')
      : hasEntries
        ? t('从左侧选择一条注解')
        : t('这个目标还没有注解')
  const description = searching
    ? t('换个关键词，或清空搜索框。')
    : filteredOut
      ? t('切回「全部」或换一个分类，左侧会重新列出条目。')
      : hasEntries
        ? t('左侧按「了解 / 注解 / 标记」筛选；选中后这里显示完整正文与来源。')
        : t('在文档、网页或 PDF 里选中文字，点「了解」「注解」或「标记」，条目就会汇总到这里；删除来源节点也不会丢。')
  return (
    <div className="flex h-full min-h-[380px] flex-col items-center justify-center px-8 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-line bg-card/70 text-ink-faint">
        <Library size={20} />
      </span>
      <p className="mt-3 text-[13px] font-medium text-ink-strong">{title}</p>
      <p className="mt-1 max-w-sm text-[11px] leading-relaxed text-ink-faint">{description}</p>
    </div>
  )
}

export function KnowledgeBasePage({ store, goalId, onDelete, onLocate }: KnowledgeBasePageProps) {
  const goal = store.goals.find((g) => g.id === goalId)
  const [filter, setFilter] = useState<Filter>('all')
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const entries = useMemo<Entry[]>(() => {
    if (!goalId) return []
    const items = store.knowledge?.[goalId] ?? []
    return items
      .filter((item): item is GoalKnowledgeItem & { annotation: Annotation } => Boolean(item.annotation))
      .map((item) => ({
        item,
        annotation: item.annotation,
        category: categoryOf(item.annotation),
      }))
      .sort(
        (a, b) =>
          (b.item.updatedAt ?? b.annotation.createdAt ?? b.item.createdAt) -
          (a.item.updatedAt ?? a.annotation.createdAt ?? a.item.createdAt),
      )
  }, [goalId, store.knowledge])

  const counts = useMemo(() => {
    const out: Record<Category, number> = { understand: 0, note: 0, mark: 0 }
    for (const entry of entries) out[entry.category] += 1
    return out
  }, [entries])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return entries.filter((entry) => {
      if (filter !== 'all' && entry.category !== filter) return false
      if (!q) return true
      return [entry.annotation.term, entry.annotation.body, entry.item.summary, entry.item.sourceTitle]
        .join('\n')
        .toLowerCase()
        .includes(q)
    })
  }, [entries, filter, search])

  // 筛选切换后原选中项可能不在当前列表里：自动落到第一条，不需要额外 setState。
  const active = filtered.find((entry) => entry.item.id === selectedId) ?? filtered[0] ?? null
  const activeHtml = useMemo(
    () => (active?.annotation.body.trim() ? renderNote(active.annotation.body) : ''),
    [active?.annotation.body],
  )

  if (!goalId || !goal) {
    return (
      <div className="flex h-full items-center justify-center bg-paper/30 p-8">
        <div className="max-w-sm text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-line bg-card/70 text-ink-faint">
            <Library size={20} />
          </span>
          <p className="mt-3 text-[13px] font-medium text-ink-strong">{t('还没有打开学习目标')}</p>
          <p className="mt-1 text-[11px] leading-relaxed text-ink-faint">
            {t('释义按目标归档；先进入一个目标，这里会汇总它的全部注解与标记。')}
          </p>
        </div>
      </div>
    )
  }

  const activeSourceLive = active?.item.sourceNodeId ? store.nodes[active.item.sourceNodeId] : undefined
  const activeSourceTitle =
    activeSourceLive?.title || active?.item.sourceTitle || (active?.item.sourceNodeId ? t('来源已删除') : t('来源未知'))
  const activeSourceMissing = Boolean(active?.item.sourceNodeId && !activeSourceLive)
  const activeTime = active
    ? active.item.updatedAt ?? active.annotation.createdAt ?? active.item.createdAt
    : 0
  const activeAnchor = active ? anchorLabel(active.annotation) : null
  const activeThread = active?.annotation.thread ?? []

  const removeActive = () => {
    if (!active || !onDelete) return
    if (
      typeof window !== 'undefined' &&
      !window.confirm(t('删除后，原文中的标记与注解样式也会消失。确定删除吗？'))
    ) {
      return
    }
    onDelete(active.item)
  }

  return (
    <div className="flex h-full min-h-0 bg-paper/30">
      <aside className="flex w-[400px] min-w-[320px] shrink-0 flex-col border-r border-line/80 bg-card/55">
        <div className="flex items-center gap-2.5 px-4 pb-3 pt-4">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-seal/15 bg-seal/10 text-seal-deep">
            <Library size={15} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <h1 className="text-[13px] font-semibold text-ink-strong">{t('释义')}</h1>
              <span className="text-[10px] tabular-nums text-ink-faint">{entries.length}</span>
            </div>
            <p className="mt-0.5 truncate text-[10px] text-ink-faint">{goal.title}</p>
          </div>
        </div>

        <div className="px-3 pb-2">
          <label className="flex h-7 items-center gap-1.5 rounded-md border border-line/80 bg-paper/50 px-2 text-ink-faint transition-colors focus-within:border-seal/45 focus-within:bg-card">
            <Search size={12} className="shrink-0" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('搜索词条、正文或来源')}
              className="min-w-0 flex-1 bg-transparent text-[11px] text-ink outline-none placeholder:text-ink-faint/75"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label={t('清空搜索')}
                className="shrink-0 rounded p-0.5 text-ink-faint transition-colors hover:bg-paper hover:text-ink"
              >
                <X size={11} />
              </button>
            )}
          </label>
        </div>

        <div className="flex items-center gap-1 overflow-x-auto border-y border-line/60 bg-paper/30 px-2.5 py-1.5">
          {FILTERS.map((item) => {
            const activeFilter = filter === item.key
            const count = item.key === 'all' ? entries.length : counts[item.key]
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={activeFilter}
                onClick={() => setFilter(item.key)}
                className={`flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[10.5px] transition-colors ${
                  activeFilter
                    ? 'bg-ink-strong font-medium text-paper'
                    : 'text-ink-soft hover:bg-paper/80 hover:text-ink'
                }`}
              >
                {t(item.label)}
                <span className={activeFilter ? 'text-paper/65' : 'text-ink-faint'}>{count}</span>
              </button>
            )
          })}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5">
          {filtered.length === 0 ? (
            <div className="px-2 py-10 text-center">
              <BookOpen size={18} className="mx-auto text-ink-faint/70" />
              <p className="mt-2 text-[10.5px] text-ink-faint">
                {search.trim()
                  ? t('没有找到匹配的词条')
                  : entries.length === 0
                    ? t('还没有注解')
                    : t('这个分类下没有条目')}
              </p>
            </div>
          ) : (
            <p className="text-[13.5px] leading-[2.15] text-ink-soft">
              {filtered.map((entry, index) => {
                const selected = entry.item.id === active?.item.id
                return (
                  <Fragment key={entry.item.id}>
                    <a
                      href={`#kb-${entry.item.id}`}
                      onClick={(event) => {
                        event.preventDefault()
                        setSelectedId(entry.item.id)
                      }}
                      aria-current={selected ? 'page' : undefined}
                      title={entry.annotation.term}
                      className={`rounded-sm underline decoration-1 underline-offset-4 transition-colors ${
                        selected
                          ? 'font-semibold text-seal decoration-seal decoration-2'
                          : 'text-seal-deep decoration-seal/35 hover:text-seal hover:decoration-seal'
                      }`}
                    >
                      {flowLabel(entry.annotation)}
                    </a>
                    {index < filtered.length - 1 && <span className="text-ink-faint/75">，</span>}
                  </Fragment>
                )
              })}
            </p>
          )}
        </div>
      </aside>

      <section className="min-w-0 flex-1 overflow-y-auto">
        {active ? (
          <article className="mx-auto max-w-[860px] px-6 pb-16 pt-8 sm:px-9">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${CATEGORY_TONE[active.category]}`}>
                <CategoryGlyph category={active.category} size={11} />
                {t(CATEGORY_LABEL[active.category])}
              </span>
              <span className="inline-flex min-w-0 items-center gap-1 text-[10px] text-ink-faint">
                <FileText size={10} className="shrink-0" />
                <span className="shrink-0">{t('来源')}：</span>
                <span className="max-w-[360px] truncate">{activeSourceTitle}</span>
              </span>
              {!activeSourceMissing && onLocate && (
                <button
                  type="button"
                  onClick={() => onLocate(active.item)}
                  className="inline-flex items-center gap-1 rounded border border-line/80 px-1.5 py-0.5 text-[10px] text-ink-soft transition-colors hover:border-seal/45 hover:text-seal"
                >
                  <ExternalLink size={10} />
                  {t('打开并定位')}
                </button>
              )}
              {activeSourceMissing && <span className="text-[10px] text-ink-faint/80">{t('节点已删除')}</span>}
            </div>

            <div className="mt-4 flex items-start justify-between gap-4">
              <h2 className="min-w-0 text-[24px] font-semibold leading-tight tracking-tight text-ink-strong">
                {active.annotation.term || t('（未命名词条）')}
              </h2>
              {onDelete && (
                <button
                  type="button"
                  onClick={removeActive}
                  className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded border border-line/80 px-2 py-1 text-[10px] text-ink-soft transition-colors hover:border-rose-400/60 hover:bg-rose-500/[0.06] hover:text-rose-600 dark:hover:text-rose-300"
                >
                  <Trash2 size={11} />
                  {t('删除')}
                </button>
              )}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-ink-faint">
              {activeAnchor && <span>{activeAnchor}</span>}
              {activeAnchor && <span className="text-line-strong">·</span>}
              <span>{t('更新于 {0}', longDate(activeTime))}</span>
            </div>

            <div className="mt-6 border-t border-line/70" />

            <div className="mt-6">
              {activeHtml ? (
                <MarkdownView html={activeHtml} className="moji-agent-md" />
              ) : (
                <div className="flex items-start gap-2 border-l-2 border-emerald-500/50 bg-emerald-500/[0.04] px-3.5 py-3 text-[11.5px] leading-relaxed text-ink-soft">
                  <Highlighter size={14} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-300" />
                  <span>{t('这条标记只有原文高亮，没有正文。')}</span>
                </div>
              )}
            </div>

            {activeThread.length > 0 && (
              <section className="mt-9">
                <div className="mb-3 flex items-center gap-2 text-[11px] font-medium text-ink-strong">
                  <MessageSquare size={13} className="text-ink-faint" />
                  {t('追问记录')}
                  <span className="text-[10px] font-normal text-ink-faint">{activeThread.length}</span>
                </div>
                <div className="space-y-2">
                  {activeThread.map((turn, index) => (
                    <div
                      key={`${turn.at}-${index}`}
                      className={`border-l-2 px-3.5 py-2.5 ${
                        turn.role === 'user'
                          ? 'border-line-strong/50 bg-paper/40'
                          : 'border-seal/25 bg-seal/[0.035]'
                      }`}
                    >
                      <div className="mb-1 text-[9.5px] font-medium text-ink-faint">
                        {turn.role === 'user' ? t('你') : t('导师')}
                      </div>
                      <MarkdownView html={renderNote(turn.content)} className="moji-agent-md text-[12.5px]" />
                    </div>
                  ))}
                </div>
              </section>
            )}

            <footer className="mt-10 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line/60 pt-3 text-[9.5px] text-ink-faint">
              <span className="inline-flex items-center gap-1">
                <Library size={10} />
                {t('存于目标释义')}
              </span>
              <span className="text-line-strong">·</span>
              <span>{activeSourceMissing ? t('来源节点已删除，知识仍保留') : t('来源节点仍在')}</span>
            </footer>
          </article>
        ) : (
          <EmptyDetail
            hasEntries={entries.length > 0}
            filteredOut={entries.length > 0 && filtered.length === 0}
            searching={Boolean(search.trim())}
          />
        )}
      </section>
    </div>
  )
}

/**
 * Knowledge base (gloss) page: the reader for **all annotations** in the current learning goal.
 *
 * Since "unified annotations into the knowledge base", gloss bodies are no longer attached to
 * nodes: nodes keep only annotationIds, and the entries themselves (including the source node
 * snapshot) live in store.knowledge[goalId]. So even after a node is deleted or the source
 * file moved, they are still readable here — that is the whole point of this page.
 *
 * After the 2026-12 annotation refactor: one mark can carry **multiple glosses**, each with its
 * own "word / sentence" kind and "AI / manual" source, and each can carry follow-up questions.
 * The page therefore reads by **word gloss / sentence gloss** columns: the left flow groups
 * by kind, and the right detail lays out every gloss under the selected mark.
 */
import { Fragment, useMemo, useState } from 'react'
import { BookOpen, ExternalLink, FileText, Highlighter, Library, MessageSquare, Search, Trash2, X } from 'lucide-react'
import type { Annotation, Gloss, GlossKind } from '../../../learn/types/node'
import type { GoalKnowledgeItem } from '../../../learn/types/knowledge'
import type { LearnStore } from '../../../learn/types'
import { glossesOf, shownGlossOf } from '../../../learn/annotationModel'
import { renderNote } from '../../../lib/markdown'
import MarkdownView from '../../MarkdownView'
import { t } from '../../../i18n'

/** Filter dimension: split by gloss "word / sentence", plus "pure marks with no gloss yet" */
type Filter = 'all' | GlossKind | 'none'

interface KnowledgeBasePageProps {
  store: LearnStore
  goalId: string | null
  /** Delete one knowledge entry: the host persists it and also removes the annotation index on the source node */
  onDelete?: (item: GoalKnowledgeItem) => void
  /** Open the source node and locate this annotation */
  onLocate?: (item: GoalKnowledgeItem) => void
}

interface Entry {
  item: GoalKnowledgeItem
  annotation: Annotation
  glosses: Gloss[]
  /** Body preferred from the first gloss (primary gloss); empty string means this mark has no gloss yet */
  body: string
}

const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'word', label: '词释义' },
  { key: 'sentence', label: '句释义' },
  { key: 'none', label: '无释义' },
]

const KIND_TONE: Record<GlossKind, string> = {
  word: 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
  sentence: 'bg-violet-500/10 text-violet-700 dark:text-violet-300',
}

const KIND_LABEL: Record<GlossKind, string> = {
  word: '词',
  sentence: '句',
}

function hasKind(entry: Entry, kind: GlossKind): boolean {
  return entry.glosses.some((gloss) => gloss.kind === kind)
}

function KindBadge({ kind }: { kind: GlossKind }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${KIND_TONE[kind]}`}>
      {t(KIND_LABEL[kind])}
      {t('释义')}
    </span>
  )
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
  if (anchor.type === 'browse') {
    if (anchor.locator?.type === 'pdf') return t('PDF 第 {0} 页', anchor.locator.pageNum)
    if (anchor.locator?.type === 'web') return t('网页第 {0}–{1} 字', anchor.locator.start, anchor.locator.end)
    if (anchor.locator?.type === 'doc') return t('文档第 {0}–{1} 字', anchor.locator.start, anchor.locator.end)
    return t('文档第 {0}–{1} 字', anchor.start, anchor.end)
  }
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
        ? t('从左侧选择一条释义')
        : t('这个目标还没有释义')
  const description = searching
    ? t('换个关键词，或清空搜索框。')
    : filteredOut
      ? t('切回「全部」或换一个分类，左侧会重新列出条目。')
      : hasEntries
        ? t('左侧按「词释义 / 句释义 / 无释义」分组；选中后这里显示全部释义与来源。')
        : t('在文档、网页或 PDF 里选中文字，点「标记」，再在浮动卡上写释义或让 AI 生成，条目就会汇总到这里。')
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

/** One gloss card in the detail: word/sentence kind, whether primary + body + follow-ups */
function GlossCard({
  gloss,
  primary,
  primaryLabel,
  first,
}: {
  gloss: Gloss
  primary: boolean
  /** Global marks are called primary gloss, local marks current gloss — not the same concept */
  primaryLabel: string
  first: boolean
}) {
  const thread = gloss.thread ?? []
  return (
    <div className={`${first ? '' : 'mt-4 border-t border-line/50 pt-4'}`}>
      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
        <KindBadge kind={gloss.kind} />
        {primary && (
          <span className="rounded bg-seal/10 px-1.5 py-0.5 font-medium text-seal-deep">{primaryLabel}</span>
        )}
        {thread.length > 0 && (
          <span className="inline-flex items-center gap-1 text-ink-faint">
            <MessageSquare size={10} />
            {t('{0} 条追问', thread.length)}
          </span>
        )}
      </div>

      <div className="mt-2">
        {gloss.body.trim() ? (
          <MarkdownView html={renderNote(gloss.body)} className="moji-agent-md" />
        ) : (
          <p className="text-[11.5px] leading-relaxed text-ink-faint">{t('这条释义还没有正文。')}</p>
        )}
      </div>

      {thread.length > 0 && (
        <div className="mt-3 space-y-2">
          {thread.map((turn, index) => (
            <div
              key={`${turn.at}-${index}`}
              className={`border-l-2 px-3.5 py-2.5 ${
                turn.role === 'user' ? 'border-line-strong/50 bg-paper/40' : 'border-seal/25 bg-seal/[0.035]'
              }`}
            >
              <div className="mb-1 text-[9.5px] font-medium text-ink-faint">
                {turn.role === 'user' ? t('你') : t('导师')}
              </div>
              <MarkdownView html={renderNote(turn.content)} className="moji-agent-md text-[12.5px]" />
            </div>
          ))}
        </div>
      )}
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
        glosses: glossesOf(item.annotation),
        body: shownGlossOf(item.annotation)?.body ?? '',
      }))
      .sort(
        (a, b) =>
          (b.item.updatedAt ?? b.annotation.createdAt ?? b.item.createdAt) -
          (a.item.updatedAt ?? a.annotation.createdAt ?? a.item.createdAt),
      )
  }, [goalId, store.knowledge])

  const counts = useMemo(() => {
    const out: Record<Filter, number> = { all: entries.length, word: 0, sentence: 0, none: 0 }
    for (const entry of entries) {
      if (entry.glosses.length === 0) out.none += 1
      if (hasKind(entry, 'word')) out.word += 1
      if (hasKind(entry, 'sentence')) out.sentence += 1
    }
    return out
  }, [entries])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return entries.filter((entry) => {
      if (filter === 'none' && entry.glosses.length > 0) return false
      if ((filter === 'word' || filter === 'sentence') && !hasKind(entry, filter)) return false
      if (!q) return true
      const glossText = entry.glosses.map((gloss) => gloss.body).join('\n')
      return [entry.annotation.term, glossText, entry.item.summary, entry.item.sourceTitle]
        .join('\n')
        .toLowerCase()
        .includes(q)
    })
  }, [entries, filter, search])

  // After switching filters the previously selected entry may be gone from the list: fall back to the first one automatically, no extra setState needed.
  const active = filtered.find((entry) => entry.item.id === selectedId) ?? filtered[0] ?? null

  const groups = useMemo(
    () => [
      { key: 'word' as const, label: t('词释义'), list: filtered.filter((entry) => hasKind(entry, 'word')) },
      { key: 'sentence' as const, label: t('句释义'), list: filtered.filter((entry) => hasKind(entry, 'sentence')) },
      { key: 'none' as const, label: t('无释义'), list: filtered.filter((entry) => entry.glosses.length === 0) },
    ],
    [filtered],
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
            {t('释义按目标归档；先进入一个目标，这里会汇总它的全部释义与标记。')}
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
  const activePrimary = active ? shownGlossOf(active.annotation) : null

  const removeActive = () => {
    if (!active || !onDelete) return
    if (
      typeof window !== 'undefined' &&
      !window.confirm(t('删除后，原文中的标记与释义也会消失。确定删除吗？'))
    ) {
      return
    }
    onDelete(active.item)
  }

  return (
    <div className="flex h-full min-h-0 bg-paper/30">
      <aside className="flex w-[clamp(288px,31vw,400px)] min-w-[280px] shrink-0 flex-col border-r border-line/80 bg-card/55">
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
              placeholder={t('搜索词条、释义或来源')}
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
                <span className={activeFilter ? 'text-paper/65' : 'text-ink-faint'}>{counts[item.key]}</span>
              </button>
            )
          })}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {filtered.length === 0 ? (
            <div className="px-2 py-10 text-center">
              <BookOpen size={18} className="mx-auto text-ink-faint/70" />
              <p className="mt-2 text-[10.5px] text-ink-faint">
                {search.trim()
                  ? t('没有找到匹配的词条')
                  : entries.length === 0
                    ? t('还没有释义')
                    : t('这个分类下没有条目')}
              </p>
            </div>
          ) : (
            groups
              .filter((group) => group.list.length > 0)
              .map((group) => (
                <section key={group.key} className="mb-5 last:mb-0">
                  <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-medium text-ink-faint">
                    {group.key === 'none' ? <Highlighter size={11} /> : <BookOpen size={11} />}
                    {group.label}
                    <span className="tabular-nums text-ink-faint/70">{group.list.length}</span>
                  </div>
                  <p className="text-[13.5px] leading-[2.05] text-ink-soft">
                    {group.list.map((entry, index) => {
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
                          {index < group.list.length - 1 && <span className="text-ink-faint/75">，</span>}
                        </Fragment>
                      )
                    })}
                  </p>
                </section>
              ))
          )}
        </div>
      </aside>

      <section className="min-w-0 flex-1 overflow-y-auto">
        {active ? (
          <article className="mx-auto max-w-[860px] px-6 pb-16 pt-8 sm:px-9">
            <div className="flex flex-wrap items-center gap-2">
              {active.glosses.length === 0 ? (
                <span className="inline-flex items-center gap-1 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                  <Highlighter size={11} />
                  {t('标记')}
                </span>
              ) : (
                <>
                  {(['word', 'sentence'] as const)
                    .filter((kind) => hasKind(active, kind))
                    .map((kind) => (
                      <KindBadge key={kind} kind={kind} />
                    ))}
                </>
              )}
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
              <span>{t('{0} 条释义', active.glosses.length)}</span>
              <span className="text-line-strong">·</span>
              <span>{t('更新于 {0}', longDate(activeTime))}</span>
            </div>

            <div className="mt-6 border-t border-line/70" />

            <div className="mt-6">
              {active.glosses.length === 0 ? (
                <div className="flex items-start gap-2 border-l-2 border-emerald-500/50 bg-emerald-500/[0.04] px-3.5 py-3 text-[11.5px] leading-relaxed text-ink-soft">
                  <Highlighter size={14} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-300" />
                  <span>{t('这条标记只有原文高亮，还没有写释义。回到原文鼠标移上去就能加一条。')}</span>
                </div>
              ) : (
                active.glosses.map((gloss, index) => (
                  <GlossCard
                    key={gloss.id}
                    gloss={gloss}
                    primary={activePrimary?.id === gloss.id}
                    primaryLabel={active.annotation.global === true ? t('第一释义') : t('当前释义')}
                    first={index === 0}
                  />
                ))
              )}
            </div>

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
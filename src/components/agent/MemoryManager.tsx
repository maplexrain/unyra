import { useEffect, useMemo, useState } from 'react'
import {
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Lightbulb,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Target,
  Trash2,
  X,
} from 'lucide-react'
import type { LearningGoal, MemoryItem, MemoryStore, MemoryType } from '../../learn/types'
import {
  MEMORY_CONTENT_MAX,
  MEMORY_KEYS_MAX,
  MEMORY_TITLE_MAX,
  normalizeKeys,
  type MemoryInput,
  type MemoryPatch,
} from '../../learn/memory'
import { pane } from '../Pane'
import { t } from '../../i18n'

/**
 * Memory management (one implementation, two shells).
 *
 * The two shells are entry points, not two sets of logic:
 * - `embedded`: super-mentor settings → 'Memory management' tab (AgentSettingsPanel);
 * - `page`: the memory tab in the document area (entry in the agent-bar composer's '+' menu).
 * Previously this was two UIs with two implementations (one flat by goal, one viewing a single
 * goal); the same thing had to be checked in two places. This time it is merged into one: data,
 * filtering, form and delete discipline live in a single place.
 *
 * The UI is partitioned by the **two memory kinds**, because their semantics really differ (see
 * learn/memory):
 * - Long-term memory is shared across goals; deleting it needs two-step confirmation — it is
 *   the common base ledger for every goal of this Agent;
 * - Working memory belongs to one goal only; if the agent finds it a burden it can be deleted,
 *   and here one click deletes it directly.
 *
 * Shared memory is retired: all memory hangs on some Agent entity. After the single-agent
 * settings page passes `lockedAgentId`, the UI only displays and writes that one entity; the
 * user no longer fills in the owner by hand.
 */

export type MemoryFilter = 'all' | MemoryType

interface Props {
  goals: LearningGoal[]
  memory: MemoryStore
  /** Current goal: default owner when creating a new working memory; null = no goal yet */
  activeGoalId: string | null
  /** Shell: settings-page tab / document-area whole page */
  variant: 'page' | 'embedded'
  /** Lock to one Agent entity: read and write this one memory only (used by the single-agent settings page) */
  lockedAgentId?: string
  /** Filter on open (the memory tab defaults to working memory) */
  initialFilter?: MemoryFilter
  /** Which goal to filter to on open (the memory tab brings it along) */
  initialGoalId?: string | null
  onCreate: (input: MemoryInput) => void
  onUpdate: (uuid: string, patch: MemoryPatch) => void
  onDelete: (uuid: string) => void
  onClearWork: (goalId: string) => void
  onToast: (msg: string) => void
}

/** Time: to the minute, enough to tell order apart */
const fmtTime = (ts: number): string =>
  new Date(ts).toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })

/** Form draft (new and edit share one shape) */
interface Draft {
  type: MemoryType
  goalId: string
  /** The Agent entity the memory belongs to */
  agentId: string
  title: string
  keys: string
  content: string
}

const emptyDraft = (type: MemoryType, goalId: string, agentId: string): Draft => ({
  type,
  goalId,
  agentId,
  title: '',
  keys: '',
  content: '',
})

export default function MemoryManager({
  goals,
  memory,
  activeGoalId,
  variant,
  lockedAgentId,
  initialFilter = 'all',
  initialGoalId = null,
  onCreate,
  onUpdate,
  onDelete,
  onClearWork,
  onToast,
}: Props) {
  const defaultAgent = lockedAgentId || 'tutor'
  const [filter, setFilter] = useState<MemoryFilter>(initialFilter)
  const [goalFilter, setGoalFilter] = useState<string>(initialGoalId ?? '')
  const [query, setQuery] = useState('')
  /** uuid currently being edited (null = not editing); `new` = creating */
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [draft, setDraft] = useState<Draft>(() =>
    emptyDraft('work', initialGoalId ?? activeGoalId ?? goals[0]?.id ?? '', defaultAgent),
  )
  /** uuid pending delete confirmation (long-term memory takes two steps) */
  const [confirmDel, setConfirmDel] = useState<string | null>(null)
  /** Goal id pending clear confirmation (clearing a whole working-memory book also takes two steps) */
  const [confirmClear, setConfirmClear] = useState<string | null>(null)
  /** uuid expanded to full text */
  const [expanded, setExpanded] = useState<string | null>(null)

  const goalTitle = useMemo(() => {
    const map = new Map(goals.map((g) => [g.id, g.question?.trim() || g.title?.trim() || '']))
    return (id: string): string => {
      const known = map.get(id)
      if (known === undefined) return t('Unknown goal')
      // A goal whose title and question are both empty still shows a label, never a blank slot
      return known || t('Untitled goal')
    }
  }, [goals])

  /** Expanded into a 'with owner' entry: each memory belongs to one Agent entity */
  const rows = useMemo(() => {
    const list: Array<{ item: MemoryItem; goalId: string | null; agentId: string }> = []
    for (const [agentId, personal] of Object.entries(memory.personal)) {
      if (lockedAgentId && agentId !== lockedAgentId) continue
      for (const item of personal.long) list.push({ item, goalId: null, agentId })
      for (const [goalId, items] of Object.entries(personal.work)) {
        for (const item of items) list.push({ item, goalId, agentId })
      }
    }
    return list.sort((a, b) => b.item.updateAt - a.item.updateAt)
  }, [memory, lockedAgentId])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter(({ item, goalId, agentId }) => {
      if (filter !== 'all' && item.type !== filter) return false
      // Goal filter applies to working memory only: long-term memory has no goal owner
      if (goalFilter && item.type === 'work' && goalId !== goalFilter) return false
      if (!q) return true
      const hay = [item.title, item.content, item.keys.join(' '), goalId ? goalTitle(goalId) : '', agentId]
        .join('\n')
        .toLowerCase()
      return hay.includes(q)
    })
  }, [rows, filter, goalFilter, query, goalTitle])

  const longRows = filtered.filter((r) => r.item.type === 'long')
  const workRows = filtered.filter((r) => r.item.type === 'work')
  const personalList = lockedAgentId
    ? [memory.personal[lockedAgentId] ?? { long: [], work: {} }]
    : Object.values(memory.personal)
  const longCount = personalList.reduce((n, p) => n + p.long.length, 0)
  const workCount = personalList.reduce(
    (n, p) => n + Object.values(p.work).reduce((m, list) => m + list.length, 0),
    0,
  )
  const activeWorkCount = activeGoalId
    ? personalList.reduce((n, p) => n + (p.work[activeGoalId]?.length ?? 0), 0)
    : 0

  // When the goal list changes (e.g. a goal just created) and the draft's owner is stale, fall back to the current goal
  useEffect(() => {
    if (!draft.goalId || !goals.some((g) => g.id === draft.goalId)) {
      const next = activeGoalId ?? goals[0]?.id ?? ''
      if (next) setDraft((d) => ({ ...d, goalId: next }))
    }
  }, [goals, activeGoalId, draft.goalId])

  const startNew = (type: MemoryType) => {
    setEditing('new')
    setConfirmDel(null)
    setDraft(emptyDraft(type, goalFilter || activeGoalId || goals[0]?.id || '', defaultAgent))
  }

  const startEdit = (item: MemoryItem, goalId: string | null, agentId: string) => {
    setEditing(item.uuid)
    setConfirmDel(null)
    setDraft({
      type: item.type,
      goalId: goalId ?? activeGoalId ?? goals[0]?.id ?? '',
      agentId: lockedAgentId || agentId,
      title: item.title,
      keys: item.keys.join(', '),
      content: item.content,
    })
  }

  const submit = () => {
    const content = draft.content.trim()
    if (!content) {
      onToast(t('Memory content cannot be empty'))
      return
    }
    if (draft.type === 'work' && !draft.goalId) {
      onToast(t('Pick a learning goal first'))
      return
    }
    if (!draft.agentId.trim()) {
      onToast(t('Select the owning agent'))
      return
    }
    if (editing === 'new') {
      onCreate({
        type: draft.type,
        agentId: lockedAgentId || draft.agentId.trim(),
        goalId: draft.type === 'work' ? draft.goalId : null,
        title: draft.title,
        keys: draft.keys,
        content,
      })
      onToast(t('Memory created'))
    } else if (editing) {
      onUpdate(editing, {
        type: draft.type,
        agentId: lockedAgentId || draft.agentId.trim(),
        ...(draft.type === 'work' ? { goalId: draft.goalId } : {}),
        title: draft.title,
        keys: draft.keys,
        content,
      })
      onToast(t('Memory updated'))
    }
    setEditing(null)
  }

  const remove = (item: MemoryItem) => {
    // Two-step confirmation for long-term memory: it is the common base ledger for every goal of this Agent
    if (item.type !== 'work' && confirmDel !== item.uuid) {
      setConfirmDel(item.uuid)
      window.setTimeout(() => setConfirmDel((cur) => (cur === item.uuid ? null : cur)), 4000)
      return
    }
    setConfirmDel(null)
    onDelete(item.uuid)
    onToast(item.type === 'long' ? t('Long-term memory deleted') : t('Working memory deleted'))
  }

  const draftKeys = normalizeKeys(draft.keys)

  /**
   * Form: on creation it is a standalone card; when editing in place in the list it carries no
   * outer frame — it is already inside that card, and wrapping another border would be 'a box in
   * a box'.
   */
  const renderForm = (bare: boolean) => (
    <section className={bare ? '' : 'rounded-xl border border-seal/30 bg-seal/5 p-3.5'}>
      <div className="flex items-center gap-2 pb-2.5 text-[12.5px] font-semibold text-ink-strong">
        <Sparkles size={13} className="text-seal" />
        {editing === 'new' ? t('New memory') : t('Edit this memory')}
        <button
          type="button"
          onClick={() => setEditing(null)}
          className="ml-auto flex h-6 w-6 items-center justify-center rounded text-ink-faint transition hover:bg-line/60 hover:text-ink"
          title={t('Cancel')}
        >
          <X size={13} />
        </button>
      </div>

      {/* Type: the two memory kinds' split is written under the buttons, visible when picking */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(['work', 'long'] as MemoryType[]).map((type) => {
          const on = draft.type === type
          return (
            <button
              key={type}
              type="button"
              onClick={() => setDraft((d) => ({ ...d, type }))}
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] transition ${
                on
                  ? 'border-seal/50 bg-seal/10 text-seal-deep'
                  : 'border-line bg-paper text-ink-soft hover:border-line-strong hover:text-ink'
              }`}
            >
              {type === 'work' ? <Target size={12} /> : <Brain size={12} />}
              {type === 'long' ? t('Long-term memory') : t('Working memory')}
            </button>
          )
        })}
        {draft.type === 'work' && goals.length > 0 && (
          <select
            value={draft.goalId}
            onChange={(e) => setDraft((d) => ({ ...d, goalId: e.target.value }))}
            className="ml-auto max-w-[220px] rounded-lg border border-line bg-paper px-2 py-1 text-[11.5px] text-ink-strong outline-none focus:border-seal/60"
          >
            {goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.question}
              </option>
            ))}
          </select>
        )}
      </div>
      {!lockedAgentId && (
        <input
          value={draft.agentId}
          onChange={(e) => setDraft((d) => ({ ...d, agentId: e.target.value }))}
          placeholder={t('Owner agent id (e.g. tutor, examiner)')}
          className="mt-1.5 w-full rounded-lg border border-line bg-paper px-2.5 py-1.5 text-[11.5px] text-ink-strong outline-none transition placeholder:text-ink-faint focus:border-seal/60"
        />
      )}
      <p className="mt-1.5 text-[10.5px] leading-relaxed text-ink-faint">
        {draft.type === 'long'
          ? t('Long-term memory belongs to this agent entity and is visible across all its goals; deletion needs confirmation.')
          : t('Working memory belongs to this agent entity and is visible only in the current goal; it can be deleted freely.')}
      </p>

      <input
        value={draft.title}
        onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
        placeholder={t('Title: one line saying what this memory is')}
        maxLength={MEMORY_TITLE_MAX}
        className="mt-2.5 w-full rounded-lg border border-line bg-paper px-2.5 py-1.5 text-[12px] text-ink-strong outline-none transition placeholder:text-ink-faint focus:border-seal/60"
      />
      <input
        value={draft.keys}
        onChange={(e) => setDraft((d) => ({ ...d, keys: e.target.value }))}
        placeholder={t('Keywords (comma-separated, up to {0})', MEMORY_KEYS_MAX)}
        className="mt-1.5 w-full rounded-lg border border-line bg-paper px-2.5 py-1.5 text-[12px] text-ink-strong outline-none transition placeholder:text-ink-faint focus:border-seal/60"
      />
      {draftKeys.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {draftKeys.map((k) => (
            <span key={k} className="rounded bg-paper-deep px-1.5 py-0.5 font-mono text-[10.5px] text-ink-soft">
              {k}
            </span>
          ))}
        </div>
      )}
      <textarea
        value={draft.content}
        onChange={(e) => setDraft((d) => ({ ...d, content: e.target.value }))}
        placeholder={t('Details: what happened / what to do / how / the result — or your impressions and agreements about the user')}
        rows={5}
        maxLength={MEMORY_CONTENT_MAX}
        className="mt-1.5 w-full resize-y rounded-lg border border-line bg-paper px-2.5 py-2 text-[12px] leading-relaxed text-ink-strong outline-none transition placeholder:text-ink-faint focus:border-seal/60"
      />
      <div className="mt-2 flex items-center gap-2">
        <span className="text-[10.5px] text-ink-faint">
          {t('{0} / {1} characters', draft.content.length, MEMORY_CONTENT_MAX)}
        </span>
        <button
          type="button"
          onClick={submit}
          disabled={!draft.content.trim()}
          className="ml-auto flex items-center gap-1 rounded-lg bg-seal px-3 py-1.5 text-[11.5px] font-medium text-white transition hover:bg-seal-deep disabled:pointer-events-none disabled:opacity-40"
        >
          <Check size={12} />
          {editing === 'new' ? t('Save') : t('Save changes')}
        </button>
      </div>
    </section>
  )

  const card = ({ item, goalId, agentId }: { item: MemoryItem; goalId: string | null; agentId: string }) => {
    const shared = item.type === 'long'
    const open = expanded === item.uuid
    const longContent = item.content.length > 180 || item.content.split('\n').length > 4
    return (
      <li key={item.uuid} className="rounded-xl border border-line bg-card px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <span
            className={`flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${
              shared ? 'bg-seal/10 text-seal-deep' : 'bg-line/60 text-ink-soft'
            }`}
          >
            {shared ? <Brain size={10} /> : <Target size={10} />}
            {item.type === 'long' ? t('Long-term') : t('Working')}
          </span>
          <h4 className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-ink-strong" title={item.title}>
            {item.title}
          </h4>
          <span className="shrink-0 text-[10.5px] tabular-nums text-ink-faint">{fmtTime(item.updateAt)}</span>
          {editing !== item.uuid && (
            <>
              <button
                type="button"
                title={t('Edit')}
                onClick={() => startEdit(item, goalId, agentId)}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-faint transition hover:bg-line/60 hover:text-ink"
              >
                <Pencil size={12} />
              </button>
              <button
                type="button"
                title={confirmDel === item.uuid ? t('Click again to confirm deletion') : shared ? t('Delete (needs confirmation)') : t('Delete')}
                onClick={() => remove(item)}
                onBlur={() => setConfirmDel((cur) => (cur === item.uuid ? null : cur))}
                className={`flex h-6 shrink-0 items-center justify-center rounded transition ${
                  confirmDel === item.uuid
                    ? 'bg-warn/10 px-1.5 text-[10.5px] font-medium text-warn-deep ring-1 ring-warn/40'
                    : 'w-6 text-ink-faint hover:bg-line/60 hover:text-warn-deep'
                }`}
              >
                {confirmDel === item.uuid ? t('Confirm deletion') : <Trash2 size={12} />}
              </button>
            </>
          )}
        </div>

        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          {agentId && (
            <span className="text-[10.5px] text-ink-faint">
              {t('Agents')}: {agentId}
            </span>
          )}
          {goalId && (
            <span className="text-[10.5px] text-ink-faint">
              {t('Belongs to')}: {goalTitle(goalId)}
            </span>
          )}
          {item.keys.map((k) => (
            <span key={k} className="rounded bg-paper-deep px-1.5 py-0.5 font-mono text-[10.5px] text-ink-soft">
              {k}
            </span>
          ))}
        </div>

        {editing === item.uuid ? (
          <div className="mt-2">{renderForm(true)}</div>
        ) : (
          <>
            <p
              className={`mt-1.5 whitespace-pre-wrap text-[11.5px] leading-relaxed text-ink-soft ${
                longContent && !open ? 'line-clamp-4' : ''
              }`}
            >
              {item.content}
            </p>
            {longContent && (
              <button
                type="button"
                onClick={() => setExpanded(open ? null : item.uuid)}
                className="mt-1 flex items-center gap-1 text-[10.5px] text-ink-faint transition hover:text-ink-soft"
              >
                {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                {open ? t('Collapse') : t('Show all')}
              </button>
            )}
          </>
        )}
      </li>
    )
  }

  const body = (
    <>
      {/* Overview */}
      <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-gradient-to-br from-card via-card to-paper-deep/50 px-4 py-3.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-seal/20 bg-seal/10 text-seal">
          <Brain size={18} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {/* The tab shell's top bar already says 'Memory management', no repeat here */}
            <h3 className="text-[13.5px] font-bold text-ink-strong">
              {variant === 'page' ? t('Overview') : t('Memory manager')}
            </h3>
            <span className="rounded-full bg-seal/15 px-2 py-0.5 text-[10.5px] font-semibold text-seal-deep">
              {t('Long-term {0} · Working {1}', longCount, workCount)}
            </span>
            {activeGoalId && (
              <span className="rounded-full bg-line/60 px-2 py-0.5 text-[10.5px] text-ink-soft">
                {t('{0} in this goal', activeWorkCount)}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-ink-faint">
            {t('Memory lives on each agent entity, split into long-term and working scopes. It is never injected automatically; the agent reads it when needed.')}
          </p>
        </div>
        <button
          type="button"
          onClick={() => (editing === 'new' ? setEditing(null) : startNew(filter === 'all' ? 'work' : filter))}
          className="flex items-center gap-1.5 rounded-xl bg-seal px-3.5 py-1.5 text-[12px] font-medium text-white transition hover:bg-seal-deep"
        >
          <Plus size={14} />
          {editing === 'new' ? t('Hide form') : t('New memory')}
        </button>
      </section>

      {/* New form: at the list top, disappears after writing */}
      {editing === 'new' && renderForm(false)}

      {/* Toolbar: search + type filter + target filter */}
      <section className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[180px] flex-1">
          <Search size={12} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('Search title, content or keywords')}
            className="w-full rounded-lg border border-line bg-paper py-1.5 pl-7 pr-2.5 text-[11.5px] text-ink-strong outline-none transition placeholder:text-ink-faint focus:border-seal/60"
          />
        </div>
        <div className="flex items-center gap-0.5 rounded-lg border border-line bg-paper p-0.5">
          {(
            [
              ['all', t('All')],
              ['long', t('Long-term')],
              ['work', t('Working')],
            ] as Array<[MemoryFilter, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`rounded-md px-2.5 py-1 text-[11px] transition ${
                filter === key ? 'bg-seal/10 font-medium text-seal-deep' : 'text-ink-soft hover:text-ink'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {(filter === 'all' || filter === 'work') && goals.length > 1 && (
          <select
            value={goalFilter}
            onChange={(e) => setGoalFilter(e.target.value)}
            className="rounded-lg border border-line bg-paper px-2 py-1.5 text-[11.5px] text-ink-soft outline-none focus:border-seal/60"
          >
            <option value="">{t('All goals')}</option>
            {goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.question}
              </option>
            ))}
          </select>
        )}
        {goalFilter &&
          Object.values(memory.personal).some((p) => (p.work[goalFilter]?.length ?? 0) > 0) && (
          <button
            type="button"
            onClick={() => {
              if (confirmClear !== goalFilter) {
                setConfirmClear(goalFilter)
                window.setTimeout(() => setConfirmClear((cur) => (cur === goalFilter ? null : cur)), 4000)
                return
              }
              setConfirmClear(null)
              onClearWork(goalFilter)
              onToast(t('Working memory of this goal cleared'))
            }}
            onBlur={() => setConfirmClear((cur) => (cur === goalFilter ? null : cur))}
            className={`flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] transition ${
              confirmClear === goalFilter
                ? 'bg-warn/10 text-warn-deep ring-1 ring-warn/40'
                : 'text-ink-faint hover:bg-line/60 hover:text-warn-deep'
            }`}
          >
            <Trash2 size={11} />
            {confirmClear === goalFilter ? t('Click again to confirm') : t('Clear working memory of this goal')}
          </button>
        )}
      </section>

      {/* Long-term memory */}
      {(filter === 'all' || filter === 'long') && (
        <section className="flex flex-col gap-2">
          <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-ink-soft">
            <Brain size={12} className="text-seal" />
            {t('Long-term memory')}
            <span className="font-normal text-ink-faint">
              {t('· Cross-goal memory owned by each agent entity, {0} entries', longRows.length)}
            </span>
          </div>
          {longRows.length ? (
            <ul className="flex flex-col gap-2">{longRows.map(card)}</ul>
          ) : (
            <p className="rounded-lg border border-dashed border-line px-3 py-2.5 text-[11px] text-ink-faint">
              {t('No long-term memory yet. Impressions, routines, and agreements an agent has about the user go here—all its goals can read them.')}
            </p>
          )}
        </section>
      )}

      {/* Working memory */}
      {(filter === 'all' || filter === 'work') && (
        <section className="flex flex-col gap-2">
          <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-ink-soft">
            <Target size={12} className="text-ink-soft" />
            {t('Working memory')}
            <span className="font-normal text-ink-faint">
              {goalFilter
                ? t('· {0}, {1}', goalTitle(goalFilter), workRows.length)
                : t('· goal-scoped, {0}', workRows.length)}
            </span>
          </div>
          {workRows.length ? (
            <ul className="flex flex-col gap-2">{workRows.map(card)}</ul>
          ) : (
            <p className="rounded-lg border border-dashed border-line px-3 py-2.5 text-[11px] text-ink-faint">
              {t('No working memory in this scope yet. After a stretch of work, an agent records where it got and what is next so it need not be restated.')}
            </p>
          )}
        </section>
      )}

      {/* Mechanism note: why these words do not appear in the conversation automatically */}
      <section className="flex items-start gap-2 rounded-xl border border-line/60 bg-paper-deep/40 p-3 text-[10.5px] leading-relaxed text-ink-faint">
        <Lightbulb size={13} className="mt-0.5 shrink-0 text-seal" />
        <div>
          <span className="font-semibold text-ink-soft">{t('Why it is not injected automatically:')}</span>
          {t(
            'Once memory is spliced into the system prompt, the prefix cache misses every turn and the context drifts. So what you write here does not change the tutor’s behaviour right away — it takes effect the next time it calls api.memory.list / get.',
          )}
        </div>
      </section>
    </>
  )

  if (variant === 'embedded') return <div className={pane(4)}>{body}</div>

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-col bg-paper">
      <header className="flex shrink-0 items-center gap-2 border-b border-line px-5 py-3">
        <Brain size={15} className="text-seal" />
        <h2 className="text-[15px] font-semibold text-ink-strong">{t('Memory manager')}</h2>
        <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink-faint">
          {initialGoalId ? `${t('Current goal')}: ${goalTitle(initialGoalId)}` : t('Long-term memory is shared across goals')}
        </span>
      </header>
      <div className={pane(4)}>{body}</div>
    </div>
  )
}

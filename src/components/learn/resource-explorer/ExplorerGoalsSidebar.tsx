/**
 * Left navigation pane of the resource explorer: the global list of learning goals.
 *
 * The goal list is laid out as a vertical sidebar (Windows Explorer style) next to the file grid
 * of the selected goal. Each row keeps the existing open / inline rename / inline delete-confirm
 * interactions.
 */
import { Folder, Plus, Trash2 } from 'lucide-react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import type { LearnStore } from '../../../learn/types'
import { t } from '../../../i18n'

export function goalLabel(goal: LearnStore['goals'][number]): string {
  return goal.title.trim() || goal.question.trim() || t('Untitled goal')
}

/* ---------- Goal row: open + delete ---------- */

/**
 * A goal entry has one extra delete entry beyond a normal resource.
 *
 * The delete button cannot be nested inside the row button (a button cannot wrap a button), so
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
        'group flex w-full items-center rounded-md transition ' +
        (active ? 'bg-line/65' : 'hover:bg-line/40')
      }
    >
      <button
        type="button"
        title={hint}
        onClick={onOpen}
        onContextMenu={onContextMenu}
        className={
          'flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-[7px] text-left text-[12px] transition ' +
          (active ? 'font-medium text-ink-strong' : 'text-ink-soft hover:text-ink')
        }
      >
        <span className="flex h-4 w-4 shrink-0 items-center justify-center text-seal/80">
          <Folder size={14} />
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
          className="mr-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-ink-faint opacity-70 transition hover:bg-seal/10 hover:text-rose-500 group-hover:opacity-100"
        >
          <Trash2 size={12} />
        </button>
      )}
    </div>
  )
}

export interface ExplorerGoalsSidebarProps {
  goals: LearnStore['goals']
  activeGoalId: string | null
  editingGoalId: string | null
  confirmingGoalId: string | null
  goalDraft: string
  onGoalDraftChange: (value: string) => void
  onNewGoal: () => void
  onOpenGoal: (goalId: string) => void
  onCommitRename: () => void
  onCancelRename: () => void
  onRequestDelete: (goalId: string) => void
  onConfirmDelete: (goalId: string) => void
  onGoalContextMenu: (e: ReactMouseEvent<HTMLButtonElement>, goalId: string) => void
}

export default function ExplorerGoalsSidebar({
  goals,
  activeGoalId,
  editingGoalId,
  confirmingGoalId,
  goalDraft,
  onGoalDraftChange,
  onNewGoal,
  onOpenGoal,
  onCommitRename,
  onCancelRename,
  onRequestDelete,
  onConfirmDelete,
  onGoalContextMenu,
}: ExplorerGoalsSidebarProps) {
  return (
    <aside
      data-explorer-goals=""
      className="flex w-[clamp(168px,22%,240px)] shrink-0 flex-col border-r border-line/70 bg-paper/45"
    >
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-line/60 px-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-[11px] font-semibold text-ink-soft">{t('Learning goals')}</span>
          <span className="text-[10px] tabular-nums text-ink-faint">{goals.length}</span>
        </div>
        <button
          type="button"
          title={t('New learning goal')}
          onClick={onNewGoal}
          className="flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-1 text-[10px] font-medium text-seal transition hover:bg-seal/10"
        >
          <Plus size={11} />
          {t('New')}
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-1.5 py-2">
        {goals.length === 0 ? (
          <p className="px-2 py-1 text-[11px] text-ink-faint">{t('No learning goals yet')}</p>
        ) : (
          goals.map((goal) =>
            editingGoalId === goal.id ? (
              <div key={goal.id} className="flex items-center gap-1.5 px-2 py-1">
                <Folder size={13} className="shrink-0 text-seal/80" />
                <input
                  autoFocus
                  value={goalDraft}
                  onChange={(e) => onGoalDraftChange(e.target.value)}
                  onBlur={onCommitRename}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      onCommitRename()
                    } else if (e.key === 'Escape') {
                      e.preventDefault()
                      onCancelRename()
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
                 * Highlighting only recognizes activeGoalId. The right pane falls back to goals[0]
                 * so it is never empty, but that fallback should not light up a row out of nowhere
                 * when no goal is actually active.
                 */
                active={goal.id === activeGoalId}
                confirming={confirmingGoalId === goal.id}
                onOpen={() => onOpenGoal(goal.id)}
                onRequestDelete={() => onRequestDelete(goal.id)}
                onConfirmDelete={() => onConfirmDelete(goal.id)}
                onContextMenu={(e) => onGoalContextMenu(e, goal.id)}
              />
            ),
          )
        )}
      </div>
    </aside>
  )
}

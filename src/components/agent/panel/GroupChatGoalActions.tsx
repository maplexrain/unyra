/**
 * Goal-bound group chats carry the goal's workspace shortcuts in their chat header, right above
 * the message list: the resource explorer and the node-universe topology overlay. Independent
 * group chats (no bound goal) hide them because neither surface has a goal to open.
 */
import { Menu, Network } from 'lucide-react'
import { t } from '../../../i18n'

export function GroupChatGoalActions({
  onToggleExplorer,
  onOpenTopology,
}: {
  onToggleExplorer?: () => void
  onOpenTopology?: () => void
}) {
  if (!onToggleExplorer && !onOpenTopology) return null
  return (
    <div data-group-goal-actions className="pointer-events-auto flex shrink-0 items-center gap-1">
      {onToggleExplorer ? (
        <button
          type="button"
          data-group-goal-action="resources"
          onClick={onToggleExplorer}
          title={t('File explorer (Alt+R)')}
          aria-label={t('Resources')}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-line/45 text-ink-soft transition hover:bg-line/70 hover:text-ink"
        >
          <Menu size={18} />
        </button>
      ) : null}
      {onOpenTopology ? (
        <button
          type="button"
          data-group-goal-action="topology"
          onClick={onOpenTopology}
          title={t('Topology (double-tap Ctrl)')}
          aria-label={t('Topology graph')}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-line/45 text-ink-soft transition hover:bg-line/70 hover:text-ink"
        >
          <Network size={18} />
        </button>
      ) : null}
    </div>
  )
}

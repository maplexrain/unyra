/**
 * Floating capsule toolbar just *outside* the scrolling message column (`.moji-chat-column`),
 * not pinned to the window/panel edge. It hosts the goal workspace shortcuts (resource explorer /
 * topology graph), the group-chat settings trigger and the scroll-to-bottom control, so none of
 * them crowd the chat header or message content.
 */
import { Database, Library, Menu, Network } from 'lucide-react'
import { t } from '../../../i18n'
import { GroupSettingsGlyph } from '../../learn/agent-team/GroupChatGlyphs'
import { FollowLatestButton } from './MessageBubble'

export function ChatSideToolbar({
  onToggleExplorer,
  onOpenTopology,
  onOpenQuestionBank,
  onOpenGlossary,
  onOpenGroupSettings,
  follow,
}: {
  onToggleExplorer?: () => void
  onOpenTopology?: () => void
  onOpenQuestionBank?: () => void
  onOpenGlossary?: () => void
  onOpenGroupSettings?: () => void
  follow?: { onClick: () => void; unread?: number; disabled?: boolean }
}) {
  if (!onToggleExplorer && !onOpenTopology && !onOpenQuestionBank && !onOpenGlossary && !onOpenGroupSettings && !follow) return null
  const buttonClass =
    'flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-line/45 text-ink-soft transition hover:bg-line/75 hover:text-ink active:scale-95'
  return (
    <div
      data-chat-side-toolbar-anchor
      className="chat-side-toolbar-anchor pointer-events-none absolute top-1/2 z-30 -translate-y-1/2"
    >
      <div
        data-chat-side-toolbar
        className="pointer-events-auto flex flex-col items-center gap-1 rounded-full border border-line/70 bg-card/95 p-1 shadow-[0_1px_4px_rgba(31,27,23,0.08)] backdrop-blur-md"
      >
        {onToggleExplorer ? (
          <button
            type="button"
            data-group-goal-action="resources"
            onClick={onToggleExplorer}
            title={t('File explorer (Alt+R)')}
            aria-label={t('Resources')}
            className={buttonClass}
          >
            <Menu size={17} />
          </button>
        ) : null}
        {onOpenTopology ? (
          <button
            type="button"
            data-group-goal-action="topology"
            onClick={onOpenTopology}
            title={t('Topology (double-tap Ctrl)')}
            aria-label={t('Topology graph')}
            className={buttonClass}
          >
            <Network size={17} />
          </button>
        ) : null}
        {onOpenQuestionBank ? (
          <button
            type="button"
            data-group-goal-action="question-bank"
            onClick={onOpenQuestionBank}
            title={t('Question bank')}
            aria-label={t('Question bank')}
            className={buttonClass}
          >
            <Database size={17} />
          </button>
        ) : null}
        {onOpenGlossary ? (
          <button
            type="button"
            data-group-goal-action="glossary"
            onClick={onOpenGlossary}
            title={t('Explanation')}
            aria-label={t('Explanation')}
            className={buttonClass}
          >
            <Library size={17} />
          </button>
        ) : null}
        {onOpenGroupSettings ? (
          <button
            type="button"
            data-group-settings-button
            onClick={onOpenGroupSettings}
            title={t('Group settings')}
            aria-label={t('Group settings')}
            className={buttonClass}
          >
            <GroupSettingsGlyph size={19} />
          </button>
        ) : null}
        {follow ? (
          <FollowLatestButton
            variant="capsule"
            onClick={follow.onClick}
            unread={follow.unread}
            disabled={follow.disabled}
          />
        ) : null}
      </div>
    </div>
  )
}

/**
 * The header of the group chat while a comment thread is open: back arrow, thread title, how many
 * comments and where the thread came from, plus who is working.
 *
 * Split out of GroupChatPanel both to keep that file under the size gate and because the block is
 * self-contained: it renders one state (thread view) and owns no state of its own.
 */
import type { ComponentProps } from 'react'
import { ArrowLeft, MessageSquare } from 'lucide-react'
import { t } from '../../../i18n'
import { WorkingAgentStack } from './WorkingAgentStack'

export function GroupThreadHeader({
  threadId,
  rootName,
  commentCount,
  workingAgents,
  onBack,
}: {
  threadId?: string
  /** Display name of the message this thread hangs on */
  rootName: string
  commentCount: number
  workingAgents: ComponentProps<typeof WorkingAgentStack>['agents']
  onBack: () => void
}) {
  return (
    <>
      <button
        type="button"
        onClick={onBack}
        title={t('Back to group')}
        className="pointer-events-auto flex h-8 w-8 items-center justify-center rounded-full text-ink-soft transition-colors hover:bg-line/30 hover:text-ink"
      >
        <ArrowLeft size={17} />
      </button>
      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-seal/10 text-seal">
        <MessageSquare size={17} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-semibold text-ink">{t('Comments')}</div>
        <div className="truncate text-[11px] text-ink-faint" title={threadId ?? undefined}>
          {t('{0} comments · original message from {1}', commentCount, rootName)}
        </div>
      </div>
      <span
        className="hidden max-w-[180px] truncate rounded-full bg-line/30 px-2 py-0.5 text-[9.5px] text-ink-faint sm:inline"
        title={threadId ?? undefined}
      >
        {threadId ?? ''}
      </span>
      {workingAgents.length ? (
        <div className="ml-auto shrink-0">
          <WorkingAgentStack agents={workingAgents} />
        </div>
      ) : null}
    </>
  )
}
/**
 * Global group-message push: when an agent in the group `@mentions the user`, a clickable
 * lightweight toast pops up horizontally centered at the top of the window. It is not part of
 * the group-chat page; it floats above the whole app. Clicking opens the corresponding target's
 * agent group-chat page; closing only dismisses this one toast.
 *
 * Revamped 2026-12-15: this toast is the face of the 'agent global message notice', so it must
 * show **who is speaking** at a glance — the agent's avatar on the left (image / icon avatar
 * both go through AgentAvatarGlyph), a small @ badge at the lower right marking this as a
 * message calling out to you, and a thin progress bar at the bottom that auto-dismisses when done.
 */
import { createPortal } from 'react-dom'
import { ArrowUpRight, AtSign, Bot, X } from 'lucide-react'
import { t } from '../../../i18n'
import { AgentAvatarGlyph } from '../agent-team/AgentAvatarGlyph'

export interface GroupMentionPushData {
  id: string
  goalId: string
  /** Resolved current display name (old messages store the name as it was back then) */
  fromName: string
  /** Current avatar id (image path / built-in avatar id); falls back to the bot icon when omitted */
  avatarId?: string
  text: string
}

/** Auto-dismiss duration: kept in sync with the Host's AUTO_HIDE_MS; the bottom progress bar runs to fill over it */
const PROGRESS_MS = 8000

export function GroupMentionPush({
  push,
  onOpen,
  onClose,
}: {
  push: GroupMentionPushData
  onOpen: (push: GroupMentionPushData) => void
  onClose: () => void
}) {
  if (typeof document === 'undefined') return null
  return createPortal(
    <div
      data-group-mention-push
      className="fixed left-1/2 top-4 z-[75] w-[min(520px,calc(100vw-32px))] -translate-x-1/2"
    >
      <div className="agent-toast">
        <div
          role="button"
          tabIndex={0}
          onClick={() => onOpen(push)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              onOpen(push)
            }
          }}
          className="group/toast relative flex cursor-pointer items-start gap-3 overflow-hidden rounded-2xl border border-line-strong/70 bg-card/95 py-2.5 pr-2 pl-2.5 shadow-[0_16px_44px_-14px_rgba(31,27,23,0.38)] backdrop-blur-xl transition-colors hover:border-seal/45 hover:bg-card"
        >
          <span className="relative mt-0.5 shrink-0">
            <span className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full bg-seal/10 text-seal-deep ring-1 ring-line/70">
              <AgentAvatarGlyph
                avatarId={push.avatarId}
                fallback={Bot}
                size={18}
                imgSize={36}
                imgClassName="h-9 w-9 rounded-full"
              />
            </span>
            <span className="absolute -right-1 -bottom-1 flex h-4 w-4 items-center justify-center rounded-full border-2 border-card bg-seal text-paper">
              <AtSign size={8} strokeWidth={2.6} />
            </span>
          </span>

          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-[12.5px] font-semibold text-ink-strong">{push.fromName}</span>
              <span className="shrink-0 text-[10.5px] text-ink-faint">{t('在群聊里 @了你')}</span>
            </span>
            <span className="mt-0.5 line-clamp-2 block text-[12px] leading-relaxed text-ink-soft">
              {push.text}
            </span>
            <span className="mt-1 inline-flex items-center gap-1 text-[10.5px] font-medium text-seal-deep">
              {t('点击打开群聊并跳到这条消息')}
              <ArrowUpRight size={10} className="transition-transform group-hover/toast:translate-x-0.5" />
            </span>
          </span>

          <button
            type="button"
            aria-label={t('关闭推送')}
            onClick={(e) => {
              e.stopPropagation()
              onClose()
            }}
            className="mt-0.5 shrink-0 rounded-md p-1 text-ink-faint transition-colors hover:bg-line/30 hover:text-ink"
          >
            <X size={13} />
          </button>

          {/* Elapsed auto-dismiss: pure decoration, not clickable */}
          <span className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-seal/10">
            <span className="agent-toast-progress" style={{ animationDuration: `${PROGRESS_MS}ms` }} />
          </span>
        </div>
      </div>
    </div>,
    document.body,
  )
}
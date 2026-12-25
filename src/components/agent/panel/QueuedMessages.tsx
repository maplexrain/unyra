/**
 * Wait queue: messages the user sent while the agent is running queue here, placed **above**
 * the input card.
 *
 * This block answers three questions: how many are queued, what each is, and whether they can
 * be moved. So each row has 'withdraw' (take it back before it starts running) and 'send now'
 * (no more waiting, this one first).
 *
 * It holds no state: the queue lives in learn/agentQueue (per session), events go up to the
 * host — this component only draws. Positioned against the input card's top edge (where the
 * slash menu used to be): queue and composer are two halves of the same thing, 'what I am about
 * to say' and 'what I already said but not yet processed'.
 */

import { Image as ImageIcon, ListOrdered, Paperclip, SendHorizontal, Undo2 } from 'lucide-react'
import type { QueuedMessage } from '../../../learn/agentQueue'
import { t } from '../../../i18n'

export interface QueuedMessagesProps {
  items: QueuedMessage[]
  /** Withdraw one: it has not started running, removing it is straightforward */
  onDrop: (id: string) => void
  /** Send one now: if the current turn is still running, abort it first */
  onSendNow: (id: string) => void
}

export function QueuedMessages({ items, onDrop, onSendNow }: QueuedMessagesProps) {
  if (!items.length) return null
  return (
    <div className="mb-2 overflow-hidden rounded-xl border border-line bg-card/85 shadow-xs backdrop-blur-md">
      <div className="flex items-center gap-1.5 border-b border-line/70 bg-paper-deep/60 px-2.5 py-1.5">
        <ListOrdered size={12} className="shrink-0 text-seal" />
        <span className="shrink-0 text-[11px] font-medium text-ink-soft">{t('Waiting to run')}</span>
        <span className="shrink-0 text-[10.5px] tabular-nums text-ink-faint">{t('{0}', items.length)}</span>
        {/* This rule must be written out: the queue advances on its own, the user does not have to guess 'what it is still waiting for' */}
        <span className="ml-auto min-w-0 truncate text-[10px] text-ink-faint">{t('Sent in order once the current reply finishes')}</span>
      </div>
      <div className="moji-scroll-none max-h-[168px] space-y-1 overflow-y-auto p-1.5">
        {items.map((m, i) => (
          <div
            key={m.id}
            className="group flex items-start gap-2 rounded-lg border border-line/60 bg-paper/70 px-2 py-1.5 transition hover:border-line-strong"
          >
            {/* The sequence number is the order it will run in (starting from 1 after the current turn settles) */}
            <span className="mt-px flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-line/70 text-[9.5px] font-semibold tabular-nums text-ink-soft">
              {i + 1}
            </span>
            <div className="min-w-0 flex-1">
              {/* Only when there is no body: the attachment-only message can be sent too (see submit in useComposer) */}
              <p className="line-clamp-2 text-[12px] leading-snug break-words whitespace-pre-wrap text-ink">
                {m.text || t('(attachments only)')}
              </p>
              {(m.images.length > 0 || m.files.length > 0) && (
                <div className="mt-1 flex items-center gap-2.5 text-[10.5px] text-ink-faint">
                  {m.images.length > 0 && (
                    <span className="flex items-center gap-1">
                      <ImageIcon size={11} />
                      {t('{0} image(s)', m.images.length)}
                    </span>
                  )}
                  {m.files.length > 0 && (
                    <span className="flex items-center gap-1">
                      <Paperclip size={11} />
                      {t('{0} file(s)', m.files.length)}
                    </span>
                  )}
                </div>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => onDrop(m.id)}
                title={t('Withdraw: this message will not be sent')}
                className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-ink-faint transition hover:bg-line/60 hover:text-ink"
              >
                <Undo2 size={11} />
                {t('Withdraw')}
              </button>
              <button
                type="button"
                onClick={() => onSendNow(m.id)}
                title={t('Send now: stop the current reply and run this one first')}
                className="flex items-center gap-1 rounded-md bg-seal/10 px-1.5 py-0.5 text-[10.5px] font-medium text-seal-deep transition hover:bg-seal/20"
              >
                <SendHorizontal size={11} />
                {t('Send now')}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

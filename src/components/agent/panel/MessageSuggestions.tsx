/**
 * 'Next step suggestions' below the message bubble.
 *
 * Data comes from `chat.send.suggest`; the copy must be in the user's voice: these are words
 * the user can say next, not a second answer from the agent. Click one → the host fills the
 * box with that line and sends it back along the current channel to the agent that sent the
 * message (shared by the private chat and group chat panels).
 */
import { CornerDownRight } from 'lucide-react'
import { t, useLocale } from '../../../i18n'

export function MessageSuggestions({
  items,
  onPick,
}: {
  items?: readonly string[]
  /** Click one: fill the box + send automatically (implemented by the host) */
  onPick?: (text: string) => void
}) {
  useLocale()
  const list = (items ?? []).map((x) => x.trim()).filter(Boolean)
  if (!list.length || !onPick) return null
  return (
    <div data-message-suggest className="mt-1.5 flex max-w-full flex-wrap gap-1.5">
      {list.map((text) => (
        <button
          key={text}
          type="button"
          onClick={(e) => {
            // The card stack shell also takes clicks (switch to that card); the suggestion is an independent action — do not flip the card along the way.
            e.stopPropagation()
            onPick(text)
          }}
          title={t('Fill input and send')}
          className="group/suggest flex max-w-full items-start gap-1 rounded-md border border-line/60 bg-card/55 px-2.5 py-1 text-left text-[11.5px] leading-snug text-ink-soft transition hover:border-seal/45 hover:bg-seal/5 hover:text-seal-deep"
        >
          <CornerDownRight
            size={11}
            className="mt-[2px] shrink-0 opacity-55 transition group-hover/suggest:opacity-90"
          />
          <span className="min-w-0 break-words">{text}</span>
        </button>
      ))}
    </div>
  )
}

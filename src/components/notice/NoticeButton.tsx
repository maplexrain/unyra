/**
 * The announcement entry in the top bar.
 *
 * Same pattern as UpdateButton: **subscribes to notice state itself** (useNotice) instead of
 * having the top bar pass 'how many unread' down as props. The top-bar area (workspace/chrome)
 * is a pure presentational component (see 'all data and callbacks come via props' at the top of
 * that file); shoving a derived value that changes on every poll in means the whole props chain
 * re-renders once every 5 minutes.
 *
 * The **red dot** means 'there are still unread announcements':
 * - What was fetched at startup and what **arrived during polling** both count as unread (the
 *   latter is the whole point of polling);
 * - Once the announcement is shown in the dialog or the user closes the dialog, it is marked
 *   read and the dot goes out.
 *
 * The dot appears only when **there are unread** items; there is no numeric badge: notices are
 * not a message stream, the count itself means nothing, and all the user wants is the single
 * signal 'something new'.
 */

import { Megaphone } from 'lucide-react'
import { unreadNotices, useNotice } from '../../lib/notice'
import { t } from '../../i18n'

interface Props {
  /** Open the notice dialog (the dialog is rendered by App; rationale in components/notice/NoticeDialog) */
  onOpen: () => void
}

export default function NoticeButton({ onOpen }: Props) {
  const { notices, store } = useNotice()
  const unread = unreadNotices(notices, store).length

  return (
    <button
      type="button"
      title={unread > 0 ? t('Announcements: {0} unread', unread) : t('Announcement')}
      onClick={onOpen}
      className="relative flex h-7 w-7 items-center justify-center rounded-md text-ink-soft transition-all hover:bg-line/60 hover:text-ink"
    >
      <Megaphone size={15} />
      {unread > 0 && (
        // Red dot: a small circle at top-right. Ringed with the bar's same color so it does not blur when pressed on the icon
        <span className="pointer-events-none absolute right-1 top-1 flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-seal opacity-60" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-seal ring-2 ring-card" />
        </span>
      )}
    </button>
  )
}

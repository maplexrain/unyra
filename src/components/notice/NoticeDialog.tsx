/**
 * Notice dialog (**portrait ratio**, 546 × 818).
 *
 * The size was measured, not guessed: crop the dialog from the UI and measure the
 * annotation box to 546 × 818 (aspect 2:3). The screenshot and window are 1:1 — in the
 * same image the current dialog measures 380 × 656, matching the code's max-w-[380px] /
 * min(78vh, 660px), so the annotation box's pixels are CSS pixels. On small windows
 * min() trims it so the dialog is not pushed off screen.
 *
 * Why portrait rather than the common horizontal bar: notices are read one by one —
 * title, date, several paragraphs, maybe an image. A horizontal bar stretches each line
 * long on a wide screen (eyes scan back and forth while reading); the portrait's narrow
 * column of a dozen chars per line feels like reading a notification on a phone, and
 * long body scrolls naturally.
 *
 * Multiple notices open in **tabs** (see NoticeFeed in lib/notice): on open it lands
 * on the first unread one instead of always returning to page one — the new one is
 * often not at the top; dumping the user back to page one every time makes them search
 * themselves.
 *
 * This component only draws: notice content and failure reasons come from the lib/notice
 * snapshot (useNotice); it does not fetch itself or decide whether to pop up — the only
 * judgment is shouldAutoShow in lib/notice.
 *
 * Body goes through renderNote (marked + DOMPurify sanitize, see lib/markdown /
 * lib/sanitize) then MarkdownView: **notices are fetched from the web**; they must
 * never execute as HTML or JS. Using MarkdownView instead of bare dangerouslySetInnerHTML
 * also gives the 'external links go to the system browser' click handling — a link in a
 * notice should not push the app UI away.
 *
 * Images: notice images are **remote** (hosted in the notice repo, served by GitHub
 * Pages, referenced in body with full https URLs). Why images cannot be packed into the
 * notice JSON: GitHub Secrets have a hard 48 KB cap; one screenshot after base64 is
 * easily tens to hundreds of KB, which does not fit. CSP img-src already allows https:
 * (see electron/csp.ts); width constraints are in .moji-agent-md img in
 * styles/markdown.css.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, Check, Info, Loader2, Megaphone, RefreshCw, X } from 'lucide-react'
import { useLeaving } from '../../lib/presence'
import { renderNote } from '../../lib/markdown'
import ModalScrim from '../ModalScrim'
import MarkdownView from '../MarkdownView'
import Logo from '../Logo'
import { t } from '../../i18n'
import { spawnInkRipple } from '../../lib/motion'
import { firstUnreadIndex, markNoticesRead, noticeFailText, optOutOfNotices, refreshNotice, useNotice } from '../../lib/notice'
import { useNoticeContent } from '../../lib/noticeImageCache'

interface Props {
  /** Close the dialog. Auto-popup and manual open go through the same path (the dialog is rendered by the App) */
  onClose: () => void
}

/** Dialog size: these two numbers are what the annotation box measured (see file header). min() only backs off small windows. */
const PANEL_W = 'min(546px, 92vw)'
const PANEL_H = 'min(818px, 88vh)'

export default function NoticeDialog({ onClose }: Props) {
  const { notices, store, loading, fail, failDetail } = useNotice()
  const { leaving, close: leave } = useLeaving(onClose)
  /** 'Do not auto-popup again': change locally first, real persistence happens on close (see close) */
  const [noAuto, setNoAuto] = useState(false)
  /** Which page is currently viewed */
  const [active, setActive] = useState(0)

  /**
   * On first fetch, land the tab on the first unread notice.
   *
   * Done once (initialised blocks later): when the notice list gets a new array reference
   * on refetch, the user's already-opened tab must not be yanked back.
   */
  const initialised = useRef(false)
  useEffect(() => {
    if (initialised.current || !notices.length) return
    initialised.current = true
    setActive(firstUnreadIndex(notices, store))
  }, [notices, store])

  // When the list shrinks (refetch or a notice disabled), do not let the index point out of bounds.
  const index = Math.min(active, Math.max(notices.length - 1, 0))
  const current = notices[index] ?? null
  const currentId = current?.id ?? null

  /**
   * Mark the displayed notice read immediately — that is what puts out the top-bar red dot.
   *
   * In an effect, not during render: writing to disk is a side effect. Switching tabs
   * also goes through here, so 'which were flipped' is 'which no longer light up', and the
   * small dots on the tabs disappear live.
   */
  useEffect(() => {
    if (currentId) void markNoticesRead([currentId])
  }, [currentId])

  const { resolvedContent } = useNoticeContent(current?.content)
  const html = useMemo(() => (resolvedContent ? renderNote(resolvedContent) : ''), [resolvedContent])

  /**
   * The only close exit: mark read → persist 'do not auto-popup' if needed → play exit
   * animation. The top-right ✕, bottom button, Esc and backdrop click all go through it
   * — miss one path and the checkbox on that path is silently dropped.
   *
   * On close, mark **all notices seen this time** read: the user has had a chance to
   * read them, so the red dot should not stay lit after closing. Newly arrived notices
   * (polled back) are not in this list, so the dot still lights if it should.
   */
  const close = () => {
    const ids = notices.map((n) => n.id)
    if (ids.length) {
      // When 'do not auto-popup' is checked, go through optOut — it also marks these read,
      // one persistence write handles both, no second markNoticesRead call to race the same field.
      if (noAuto) void optOutOfNotices(ids)
      else void markNoticesRead(ids)
    }
    leave()
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // close is rebuilt every time (closure carries noAuto / notices); here only the attach / detach pair matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noAuto, notices])

  return (
    <ModalScrim z="z-[60]" leaving={leaving} onClose={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('Announcement')}
        style={{ width: PANEL_W, height: PANEL_H }}
        className={
          'relative flex flex-col overflow-hidden rounded-[20px] border border-line-strong bg-paper ' +
          'shadow-[0_28px_70px_rgba(31,27,23,0.32)] ' +
          (leaving ? 'moji-dialog-out' : 'moji-dialog-in')
        }
      >
        <NoticeHeader count={notices.length} onClose={close} />

        {notices.length > 1 && (
          <NoticeTabs notices={notices} active={index} readIds={store.readIds} onPick={setActive} />
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <NoticeBody
            loading={loading}
            fail={fail}
            failDetail={failDetail}
            html={html}
            current={current}
            hasAny={notices.length > 0}
          />
        </div>

        <NoticeFooter noAuto={noAuto} setNoAuto={setNoAuto} onClose={close} hasNotice={notices.length > 0} />
      </div>
    </ModalScrim>
  )
}

/* ---------- Header: small seal-colored strip + title bar ---------- */

function NoticeHeader({ count, onClose }: { count: number; onClose: () => void }) {
  return (
    <div className="relative shrink-0 border-b border-line bg-gradient-to-b from-seal/12 to-transparent">
      {/* A seal-colored gradient strip at the top: instantly recognizable as an announcement, without a large area of color (that reads poorly on dark themes) */}
      <div className="h-1 w-full bg-gradient-to-r from-seal via-seal-deep to-seal" />
      {/* Two soft glows at the corners, pure decoration: no layout, no click capture */}
      <div className="pointer-events-none absolute -right-10 -top-8 h-28 w-28 rounded-full bg-seal/10 blur-xl" />
      <div className="pointer-events-none absolute -left-8 top-6 h-20 w-20 rounded-full bg-seal/5 blur-xl" />

      <div className="relative flex items-center gap-2 px-5 py-3">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-seal/15 text-seal">
          <Megaphone size={13} />
        </span>
        <span className="text-[11px] font-medium tracking-[0.22em] text-seal-deep">{t('Announcement')}</span>
        {count > 1 && (
          <span className="rounded-full bg-seal/12 px-1.5 py-0.5 text-[10.5px] text-seal-deep">
            {t('{0} notices', count)}
          </span>
        )}
        <button
          type="button"
          title={t('Close')}
          onClick={(e) => { spawnInkRipple(e); onClose(); }}
          className="ml-auto flex h-7 w-7 items-center justify-center rounded-lg text-ink-soft transition hover:bg-line/70 hover:text-ink"
        >
          <X size={15} />
        </button>
      </div>
    </div>
  )
}

/* ---------- Tabs: only when there are multiple notices ---------- */

function NoticeTabs({
  notices,
  active,
  readIds,
  onPick,
}: {
  notices: Array<{ id: string; title: string }>
  active: number
  readIds: string[]
  onPick: (i: number) => void
}) {
  return (
    <div className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-line px-4 py-2">
      {notices.map((n, i) => {
        const on = i === active
        const unread = !readIds.includes(n.id)
        return (
          <button
            key={n.id}
            type="button"
            title={n.title}
            aria-selected={on}
            onClick={() => onPick(i)}
            className={
              'flex max-w-[190px] shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] transition ' +
              (on ? 'bg-seal/15 font-medium text-seal-deep' : 'text-ink-soft hover:bg-line/60 hover:text-ink')
            }
          >
            {/* Unread ones get a small red dot: at a glance you can see which one hasn't been read */}
            {unread && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-seal" />}
            <span className="truncate">{n.title}</span>
          </button>
        )
      })}
    </div>
  )
}

/* ---------- Body: loading / failed / empty / content ---------- */

function NoticeBody({
  loading,
  fail,
  failDetail,
  html,
  current,
  hasAny,
}: {
  loading: boolean
  fail: ReturnType<typeof useNotice>['fail']
  failDetail?: string
  html: string
  current: { title: string; publishedAt?: string; minVersion?: string } | null
  hasAny: boolean
}) {
  const bodyRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const el = bodyRef.current
    if (!el) return
    const onImgError = (e: Event) => {
      const target = e.target as HTMLImageElement
      if (target && target.tagName === 'IMG') {
        target.dataset.noticeImgFailed = '1'
        target.classList.add('opacity-40', 'grayscale')
        if (!target.title) target.title = t('Image failed to load; check your network')
      }
    }
    el.addEventListener('error', onImgError, true)
    return () => el.removeEventListener('error', onImgError, true)
  }, [html])

  if (loading && !hasAny) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-ink-faint">
        <Loader2 size={18} className="animate-spin" />
        <span className="text-[12px]">{t('Loading announcement…')}</span>
      </div>
    )
  }

  if (!current) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-2 text-center">
        <Logo size={34} />
        {fail ? (
          <>
            <p className="text-[12px] leading-relaxed text-warn-deep">
              {/* noticeFailText already goes through t() internally; no wrapper here */}
              {noticeFailText(fail, failDetail)}
            </p>
            <button
              type="button"
              onClick={() => void refreshNotice()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-[11.5px] text-ink-soft transition hover:border-line-strong hover:text-ink"
            >
              <RefreshCw size={12} />
              {t('Retry')}
            </button>
          </>
        ) : (
          <>
            <p className="text-[13px] font-medium text-ink-soft">{t('No new announcements right now')}</p>
            <p className="text-[11.5px] leading-relaxed text-ink-faint">{t('New messages will show up here.')}</p>
          </>
        )}
      </div>
    )
  }

  return (
    <article>
      <h2 className="break-words text-[19px] font-semibold leading-snug text-ink-strong">{current.title}</h2>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-faint">
        {current.publishedAt && (
          <span className="inline-flex items-center gap-1">
            <CalendarDays size={11} />
            {current.publishedAt}
          </span>
        )}
        {current.minVersion && (
          <span className="rounded-full bg-line/60 px-1.5 py-0.5 text-[10.5px] text-ink-soft">
            {t('For v{0} and above', current.minVersion)}
          </span>
        )}
      </div>
      <div className="mt-3 h-px w-full bg-line/70" />
      <div ref={bodyRef}>
        <MarkdownView html={html} className="moji-agent-md mt-3 text-[13.5px] leading-relaxed text-ink" />
      </div>
    </article>
  )
}

/* ---------- Footer: don't auto-pop up again + got it ---------- */

function NoticeFooter({
  noAuto,
  setNoAuto,
  onClose,
  hasNotice,
}: {
  noAuto: boolean
  setNoAuto: (v: boolean) => void
  onClose: () => void
  hasNotice: boolean
}) {
  return (
    <div className="shrink-0 border-t border-line bg-card/60 px-4 py-3">
      {hasNotice && (
        <label
          title={t('When checked, announcements will not auto-open on launch; new versions still show once.')}
          className="mb-2.5 flex cursor-pointer select-none items-center gap-2 text-[11.5px] text-ink-soft transition hover:text-ink"
        >
          <input
            type="checkbox"
            className="peer sr-only"
            checked={noAuto}
            onChange={(e) => setNoAuto(e.target.checked)}
          />
          <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border border-line-strong bg-paper text-transparent transition peer-checked:border-seal peer-checked:bg-seal peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-seal/40">
            <Check size={11} strokeWidth={3.5} />
          </span>
          {t('Don’t open automatically')}
        </label>
      )}

      <div className="flex items-center gap-2">
        <span className="inline-flex items-center gap-1 text-[10.5px] text-ink-faint">
          <Info size={11} />
          {t('Still shows once after an update')}
        </span>
        <button
          type="button"
          onClick={(e) => { spawnInkRipple(e); onClose(); }}
          className="ml-auto rounded-lg bg-seal px-4 py-1.5 text-[12px] font-medium text-white shadow-sm transition moji-press hover:bg-seal-deep"
        >
          {t('Got it')}
        </button>
      </div>
    </div>
  )
}

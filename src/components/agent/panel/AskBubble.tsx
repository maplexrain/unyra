/**
 * The ask bubble in the channel: moves the structured form from 'above the composer' into the
 * message stream.
 *
 * The key point is that it **expires**: a progress bar at the bottom counts down by expiresAt,
 * and when time runs out the form is invalid; the bubble itself stays in the chat history, so
 * the user sees the 'expired / submitted / cancelled' state. Work-initiated asks go through
 * here too — identity uses the owning role, the UI does not need to know it is work asking.
 *
 * On hover the bubble **freezes the local countdown and tells the host to pause the expiry
 * timer**: the user is already filling the form; it must not expire under their hand while they
 * read the question or type.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Clock3, HelpCircle, XCircle } from 'lucide-react'
import type { AskAnswers } from '../../../agent/tools'
import type { ChannelAsk } from '../../../agent/types'
import { ASK_BUBBLE_TTL_MS } from '../../../agent/sandbox/limits'
import { t } from '../../../i18n'
import { AskFormCard } from './AskFormCard'

export function AskBubble({
  ask,
  actorName,
  onSubmit,
  onCancel,
  onExpire,
  onHover,
}: {
  ask: ChannelAsk
  actorName: string
  onSubmit?: (answers: AskAnswers) => void
  onCancel?: () => void
  onExpire?: () => void
  /** Hover / leave: the host pauses or resumes the ask expiry timer accordingly */
  onHover?: (hovering: boolean) => void
}) {
  const [now, setNow] = useState(() => Date.now())
  /** Local effective deadline: frozen while hovering; on leave it restarts from the remaining time */
  const [deadline, setDeadline] = useState(ask.expiresAt)
  /** Progress bar total duration: the host always mounts it by ASK_BUBBLE_TTL_MS; extending expiresAt on hover must not refill the ratio */
  const totalRef = useRef(Math.max(1, ASK_BUBBLE_TTL_MS))
  const [hovering, setHovering] = useState(false)
  /** Time remaining when hover starts; both the countdown readout and the progress bar use it while hovering */
  const [heldRemaining, setHeldRemaining] = useState<number | null>(null)
  const expiredRef = useRef(false)
  const hoveringRef = useRef(false)
  const onHoverRef = useRef(onHover)
  const cardRef = useRef<HTMLDivElement>(null)
  /** Real height measured from the outside: on content switch it transitions from the old height to the new one instead of jumping instantly */
  const [cardHeight, setCardHeight] = useState<number | undefined>(undefined)

  useLayoutEffect(() => {
    const el = cardRef.current
    if (!el) return
    const update = () => setCardHeight(el.getBoundingClientRect().height)
    update()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    onHoverRef.current = onHover
  }, [onHover])

  /** On switch-away / close the bubble unmounts: the host timer must not be left permanently paused. */
  useEffect(() => {
    return () => {
      if (hoveringRef.current) {
        hoveringRef.current = false
        onHoverRef.current?.(false)
      }
    }
  }, [])

  useEffect(() => {
    setDeadline(ask.expiresAt)
    setNow(Date.now())
    expiredRef.current = false
  }, [ask.id, ask.expiresAt])

  const remaining =
    hovering && heldRemaining !== null ? heldRemaining : Math.max(0, deadline - now)
  const pending = ask.status === 'pending' && remaining > 0
  const stalePending = ask.status === 'pending' && remaining <= 0
  const total = totalRef.current
  const ratio = Math.max(0, Math.min(1, remaining / total))
  const seconds = Math.ceil(remaining / 1000)

  useEffect(() => {
    if (ask.status !== 'pending' || hovering) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [ask.status, hovering])

  useEffect(() => {
    if (ask.status !== 'pending' || hovering || remaining > 0 || expiredRef.current) return
    expiredRef.current = true
    onExpire?.()
  }, [ask.status, hovering, remaining, onExpire])

  const handleEnter = () => {
    if (ask.status !== 'pending') return
    hoveringRef.current = true
    setHeldRemaining(Math.max(0, deadline - Date.now()))
    setHovering(true)
    onHover?.(true)
  }

  const handleLeave = () => {
    if (!hovering) return
    hoveringRef.current = false
    const left = heldRemaining ?? Math.max(0, deadline - Date.now())
    setDeadline(Date.now() + left)
    setNow(Date.now())
    setHovering(false)
    setHeldRemaining(null)
    onHover?.(false)
  }

  const statusLine =
    ask.status === 'answered'
      ? t('✅ Submitted')
      : ask.status === 'cancelled'
        ? t('Cancelled')
        : ask.status === 'expired' || stalePending
          ? t('⌛ Expired')
          : ''

  return (
    <div
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
      className="w-full max-w-[450px] overflow-hidden transition-[height] duration-300 ease-out"
      style={cardHeight === undefined ? undefined : { height: cardHeight }}
      data-ask-height-transition="true"
    >
      <div
        ref={cardRef}
        className="w-full rounded-lg border border-seal/25 bg-bubble-agent px-3 py-2.5"
      >
        <div className="flex items-center gap-1.5 px-0.5 pb-1.5 text-[11px]">
          {pending ? <Clock3 size={12} className="shrink-0 text-seal" /> : <HelpCircle size={12} className="shrink-0 text-ink-faint" />}
          <span className="min-w-0 flex-1 truncate font-medium text-ink-strong">
            {actorName} · {ask.form.title || t('Just a few things to confirm first')}
          </span>
          {pending ? (
            <span className="shrink-0 tabular-nums text-ink-faint">{seconds}s</span>
          ) : (
            <span className="shrink-0 text-ink-faint">{statusLine}</span>
          )}
        </div>
        {pending ? (
          <AskFormCard
            form={ask.form}
            hideTitle
            onSubmit={(answers) => onSubmit?.(answers)}
            onCancel={() => onCancel?.()}
          />
        ) : ask.status === 'answered' ? (
          <AskFormCard
            form={ask.form}
            hideTitle
            readOnly
            submittedAnswers={ask.answers}
            onSubmit={() => {}}
            onCancel={() => {}}
          />
        ) : ask.status === 'expired' || stalePending ? (
          <AskFormCard
            form={ask.form}
            hideTitle
            readOnly
            expired
            onSubmit={() => {}}
            onCancel={() => {}}
          />
        ) : (
          <div className="flex items-center gap-1.5 rounded-lg bg-line/20 px-2.5 py-2 text-[11.5px] text-ink-soft">
            <XCircle size={13} className="text-ink-faint" />
            <span>{t('Form cancelled.')}</span>
          </div>
        )}
        {pending ? (
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-line/50" aria-label={t('Time remaining')}>
            <div
              className="h-full rounded-full bg-seal/70 transition-[width] duration-1000 ease-linear"
              style={{ width: Math.round(ratio * 100) + '%' }}
            />
          </div>
        ) : null}
      </div>
    </div>
  )
}

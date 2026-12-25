/**
 * Two-layer report bubble: `text` separates the short / detailed body with a standalone
 * `---` line.
 *
 * The default is the conversational short report above the divider; when a detailed section
 * exists, a 'show details / collapse details' toggle is offered. On section change the body
 * fades in and the container height tweens, avoiding a sudden jump or flash of the whole
 * content. The component owns only the body and the toggle button; bubble background, avatar
 * and meta info stay with GroupChatPanel / RoleChatView.
 *
 * Work status is no longer parsed from the body: the `[title](work: id)` syntax is
 * deprecated, and status is rendered uniformly by the WorkDock below the message list from
 * the ledger.
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { t } from '../../../i18n'
import { splitChatText } from '../../../lib/chatText'
import { BubbleRichText } from './BubbleRichText'

const SWAP_MS = 220

export function BubbleBody({
  text,
  names = [],
  labels,
  tone = 'agent',
  onMention,
}: {
  text: string
  names?: string[]
  labels?: Record<string, string>
  tone?: 'user' | 'agent'
  onMention?: (name: string) => void
}) {
  const [open, setOpen] = useState(false)
  const parts = useMemo(() => splitChatText(text), [text])
  const hasDetail = Boolean(parts.detail)
  const showingDetail = hasDetail && open
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const lastHeightRef = useRef(0)

  /** Tween the container from the old height to the new one on section change; respects the 'reduce motion' preference. */
  useLayoutEffect(() => {
    const el = bodyRef.current
    if (!el) return
    const next = el.scrollHeight
    const prev = lastHeightRef.current
    lastHeightRef.current = next
    if (!prev || prev === next) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    el.style.height = `${prev}px`
    el.style.overflow = 'hidden'
    const anim = el.animate(
      [{ height: `${prev}px` }, { height: `${next}px` }],
      { duration: SWAP_MS, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)' },
    )
    const done = () => {
      el.style.height = ''
      el.style.overflow = ''
    }
    anim.addEventListener('finish', done)
    return () => {
      anim.removeEventListener('finish', done)
      anim.cancel()
      done()
    }
  }, [showingDetail])

  return (
    <>
      <div ref={bodyRef}>
        <div key={showingDetail ? 'detail' : 'brief'} className={hasDetail ? 'moji-bubble-swap' : undefined}>
          <BubbleRichText
            text={showingDetail ? parts.detail : parts.brief}
            names={names}
            labels={labels}
            tone={tone}
            onMention={onMention}
          />
        </div>
      </div>
      {hasDetail ? (
        <button
          type="button"
          data-bubble-detail-toggle="true"
          aria-expanded={showingDetail}
          onClick={() => setOpen((v) => !v)}
          className="mt-1.5 inline-flex items-center gap-0.5 rounded text-[10.5px] font-medium text-ink-faint transition hover:text-seal"
        >
          {showingDetail ? (
            <>
              {t('Hide details')}
              <ChevronUp size={11} aria-hidden="true" />
            </>
          ) : (
            <>
              {t('View details')}
              <ChevronDown size={11} aria-hidden="true" />
            </>
          )}
        </button>
      ) : null}
    </>
  )
}

/**
 * 'Understand' follow-up window: message list on top (first gloss + follow-up round-trips),
 * input box below.
 *
 * Context is 'system prompt + understand instruction + first gloss + both sides' follow-up
 * answers': the first gloss is an assistant message, later user/assistant turns are stored in
 * thread, and everything persists on the annotation (one each for doc / PDF annotation); it
 * survives reopening the tab.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { AnnotationTurn } from '../../../learn/types'
import { followUpUnderstand, type UnderstandRequest } from '../../../learn/ai/understand'
import { renderNote } from '../../../lib/markdown'
import { clamp } from '../../../lib/num'
import { t } from '../../../i18n'

interface Props {
  term: string
  /** Tab title / location, shown under the window title to tell the user 'where the follow-up is' */
  tabLabel: string
  request: UnderstandRequest
  /** Currently saved gloss (the model may rewrite it) */
  explanation: string
  initialThread?: AnnotationTurn[]
  /** Trigger button position (viewport coords); the panel attaches near it */
  anchor?: { x: number; y: number }
  /** Write the gloss / follow-up record back to the annotation (doc via store, PDF via setAnnotations) */
  onPersist: (patch: { body?: string; thread?: AnnotationTurn[] }) => void
  onClose: () => void
}

const PANEL_W = 400
const PANEL_MAX_H = 600
const GAP = 10


/** Panel position: below the button; flips above if it does not fit; horizontally clamped on-screen */
function placePanel(anchor?: { x: number; y: number }): {
  left: number
  top: number
  maxHeight: number
  width: number
} {
  if (typeof window === 'undefined') return { left: 24, top: 24, maxHeight: PANEL_MAX_H, width: PANEL_W }
  const vw = window.innerWidth
  const vh = window.innerHeight
  const width = Math.min(PANEL_W, Math.max(280, vw - 16))
  const maxHeight = Math.min(PANEL_MAX_H, Math.max(240, vh - 16))
  const fallbackLeft = Math.max(8, vw - width - 18)
  const fallbackTop = Math.max(8, vh - maxHeight - 18)
  if (!anchor) return { left: fallbackLeft, top: fallbackTop, maxHeight, width }
  const left = clamp(anchor.x - 18, 8, Math.max(8, vw - width - 8))
  const below = anchor.y + GAP
  const above = anchor.y - maxHeight - GAP
  const top = below + maxHeight <= vh - 8 ? below : Math.max(8, above)
  return { left, top, maxHeight, width }
}

export default function UnderstandChatPanel({
  term,
  tabLabel,
  request,
  explanation,
  initialThread,
  anchor,
  onPersist,
  onClose,
}: Props) {
  const [body, setBody] = useState(explanation)
  const [thread, setThread] = useState<AnnotationTurn[]>(initialThread ?? [])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  /** Body currently streaming back: appended by increment for a typewriter effect */
  const [streaming, setStreaming] = useState('')
  const [error, setError] = useState('')
  const listRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const aliveRef = useRef(true)
  /** Panel position: starts near the button; after the header bar is dragged it stays where dragged */
  const [pos, setPos] = useState(() => placePanel(anchor))
  const dragRef = useRef<{ dx: number; dy: number } | null>(null)
  const followCount = thread.reduce((n, x) => n + (x.role === 'user' ? 1 : 0), 0)

  // When the follow-up target changes (anchor moved), return near the button; the dragged position lasts only for this panel session.
  // Also re-fit when the window resizes so the panel never stays partially off-screen.
  useEffect(() => {
    const reposition = () => setPos(placePanel(anchor))
    reposition()
    window.addEventListener('resize', reposition)
    return () => window.removeEventListener('resize', reposition)
  }, [anchor?.x, anchor?.y])

  const onDragStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('button')) return
    dragRef.current = { dx: e.clientX - pos.left, dy: e.clientY - pos.top }
    e.currentTarget.setPointerCapture(e.pointerId)
    e.preventDefault()
  }
  const onDragMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current
    if (!d) return
    const maxLeft = Math.max(8, window.innerWidth - pos.width - 8)
    const maxTop = Math.max(8, window.innerHeight - pos.maxHeight - 8)
    setPos((p) => ({
      ...p,
      left: clamp(e.clientX - d.dx, 8, maxLeft),
      top: clamp(e.clientY - d.dy, 8, maxTop),
    }))
  }
  const onDragEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    dragRef.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }

  useEffect(() => {
    aliveRef.current = true
    inputRef.current?.focus()
    return () => {
      aliveRef.current = false
      abortRef.current?.abort()
    }
  }, [])

  // New messages scroll to the bottom: the chat window has limited height, auto-follow to the last message; stream increments follow too
  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [thread.length, busy, body, streaming])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  const send = () => {
    const text = draft.trim()
    if (!text || busy) return
    const userTurn: AnnotationTurn = { role: 'user', content: text, at: Date.now() }
    const nextThread = [...thread, userTurn]
    setThread(nextThread)
    setDraft('')
    setError('')
    setStreaming('')
    setBusy(true)
    // Persist the user's follow-up first: even if the answer fails, the record and count are not lost
    onPersist({ thread: nextThread })
    const ac = new AbortController()
    abortRef.current = ac
    void followUpUnderstand({
      request,
      explanation: body,
      // History carries only pre-send turns; the new question is appended separately as message, to avoid duplicating a user message
      thread,
      message: text,
      signal: ac.signal,
      // Append each chunk the model emits; clear non-answer temporary body between tool hops
      onDelta: (chunk) => {
        if (aliveRef.current) setStreaming((prev) => prev + chunk)
      },
      onReset: () => {
        if (aliveRef.current) setStreaming('')
      },
      onWrite: (next) => {
        if (!aliveRef.current) return
        setBody(next)
        onPersist({ body: next })
      },
    })
      .then(({ reply, explanation: latest }) => {
        if (!aliveRef.current) return
        // Close the streaming bubble before recording the formal turn: avoid 'answer already shown but a "answering" flash below'
        setBusy(false)
        const assistant: AnnotationTurn = { role: 'assistant', content: reply, at: Date.now() }
        const done = [...nextThread, assistant]
        setThread(done)
        setBody(latest)
        setStreaming('')
        onPersist({ thread: done, body: latest })
      })
      .catch((err: unknown) => {
        if (!aliveRef.current || ac.signal.aborted) return
        setBusy(false)
        setStreaming('')
        setError(err instanceof Error ? err.message : t('Follow-up failed, please retry'))
      })
      .finally(() => {
        if (!aliveRef.current) return
        setBusy(false)
        abortRef.current = null
        inputRef.current?.focus()
      })
  }

  return (
    <div
      className="fixed z-[70] flex flex-col overflow-hidden rounded-xl border border-line-strong bg-card text-ink shadow-[0_18px_48px_rgba(0,0,0,0.28)]"
      style={{ left: pos.left, top: pos.top, width: pos.width, height: pos.maxHeight, maxHeight: pos.maxHeight }}
      role="dialog"
      aria-label={t('Explanation · {0}', term)}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className="flex cursor-move select-none items-start gap-2 border-b border-line px-3.5 py-2.5"
        style={{ touchAction: 'none' }}
        onPointerDown={onDragStart}
        onPointerMove={onDragMove}
        onPointerUp={onDragEnd}
        onPointerCancel={onDragEnd}
      >
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium text-ink">{t('Explanation · {0}', term)}</div>
          <div className="mt-0.5 truncate text-[10.5px] text-ink-faint">
            {tabLabel}
            {followCount > 0 ? ` · ${t('{0} follow-ups', followCount)}` : ''}
          </div>
        </div>
        <button
          type="button"
          className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded text-ink-faint hover:bg-line hover:text-ink"
          title={t('Close')}
          aria-label={t('Close')}
          onClick={onClose}
        >
          <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.4">
            <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
          </svg>
        </button>
      </div>

      <div ref={listRef} className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-3.5 py-3">
        {/* First gloss: the first entry outside asks, also the context shared by later follow-ups */}
        {body.trim() && (
          <div className="flex justify-start">
            <div className="max-w-[88%] rounded-lg rounded-tl-sm border border-line bg-paper px-2.5 py-2">
              <div
                className="moji-agent-md text-[11px] leading-relaxed text-ink"
                dangerouslySetInnerHTML={{ __html: renderNote(body) }}
              />
            </div>
          </div>
        )}
        {thread.map((turn, i) => (
          <div key={i} className={turn.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
            <div
              className={
                turn.role === 'user'
                  ? 'max-w-[85%] rounded-lg rounded-tr-sm bg-seal px-2.5 py-2 text-[11px] leading-relaxed text-white'
                  : 'max-w-[88%] rounded-lg rounded-tl-sm border border-line bg-paper px-2.5 py-2'
              }
            >
              {turn.role === 'user' ? (
                <div className="whitespace-pre-wrap break-words">{turn.content}</div>
              ) : (
                <div
                  className="moji-agent-md text-[11px] leading-relaxed text-ink"
                  dangerouslySetInnerHTML={{ __html: renderNote(turn.content) }}
                />
              )}
            </div>
          </div>
        ))}
        {busy && (
          <div className="flex justify-start">
            <div className="max-w-[88%] rounded-lg rounded-tl-sm border border-line bg-paper px-2.5 py-2">
              {streaming.trim() ? (
                <div
                  className="moji-agent-md text-[11px] leading-relaxed text-ink"
                  dangerouslySetInnerHTML={{ __html: renderNote(streaming) }}
                />
              ) : (
                <div className="flex items-center gap-1.5 text-[11px] text-ink-faint">
                  <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-seal" />
                  {t('Answering…')}
                </div>
              )}
              {streaming.trim() && (
                <span className="ml-0.5 inline-block h-[1em] w-[2px] animate-pulse bg-seal align-baseline" />
              )}
            </div>
          </div>
        )}
        {error && <div className="rounded bg-seal/10 px-2 py-1.5 text-[11px] text-seal-deep">{error}</div>}
      </div>

      <div className="border-t border-line px-3 py-2.5">
        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            rows={2}
            value={draft}
            disabled={busy}
            placeholder={t('Type a follow-up; Enter to send, Shift+Enter for a new line')}
            className="max-h-24 min-h-[46px] min-w-0 flex-1 resize-none rounded-lg border border-line bg-paper px-2.5 py-2 text-[12px] leading-relaxed text-ink outline-none placeholder:text-ink-faint focus:border-seal/50 disabled:opacity-60"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                send()
              }
            }}
          />
          <button
            type="button"
            disabled={busy || !draft.trim()}
            onClick={send}
            className="h-[30px] shrink-0 rounded-md bg-seal px-3 text-[11.5px] font-medium text-white transition-colors hover:bg-seal-deep disabled:cursor-not-allowed disabled:opacity-45"
          >
            {t('Send')}
          </button>
        </div>
        <div className="mt-1.5 text-[10px] text-ink-faint">{t('Follow up in this tab')}</div>
      </div>
    </div>
  )
}


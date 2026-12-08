/**
 * 「了解」追问窗口：上方消息列表（首次释义 + 追问往返），下方输入框。
 *
 * 上下文就是「系统提示词 + 了解指令 + 首次释义 + 双方追问回答」：
 * 首次释义作为 assistant 消息，thread 里存后续的 user/assistant 轮次，
 * 全部持久化在注解上（文档注解 / PDF 注解各自一份），重开页签也还在。
 */
import { useEffect, useRef, useState } from 'react'
import type { AnnotationTurn } from '../../../learn/types'
import { followUpUnderstand, type UnderstandRequest } from '../../../learn/ai/understand'
import { renderNote } from '../../../lib/markdown'
import { t } from '../../../i18n'

interface Props {
  term: string
  /** 页签标题 / 位置，显示在窗口标题下，告诉用户「在哪儿追问」 */
  tabLabel: string
  request: UnderstandRequest
  /** 当前保存的释义（模型可能改写它） */
  explanation: string
  initialThread?: AnnotationTurn[]
  /** 触发按钮的位置（视口坐标），窗口据此贴过去 */
  anchor?: { x: number; y: number }
  /** 把释义 / 追问记录写回注解（文档走 store，PDF 走 setAnnotations） */
  onPersist: (patch: { body?: string; thread?: AnnotationTurn[] }) => void
  onClose: () => void
}

const PANEL_W = 360
const PANEL_MAX_H = 460
const GAP = 10

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(n, max))
}

/** 弹窗位置：贴着按钮下方；下方放不下就翻到上方；水平夹取不出屏 */
function placePanel(anchor?: { x: number; y: number }): { left: number; top: number; maxHeight: number } {
  if (typeof window === 'undefined') return { left: 24, top: 24, maxHeight: PANEL_MAX_H }
  const vw = window.innerWidth
  const vh = window.innerHeight
  const maxHeight = Math.min(PANEL_MAX_H, vh - 16)
  const fallbackLeft = Math.max(8, vw - PANEL_W - 18)
  const fallbackTop = Math.max(8, vh - maxHeight - 18)
  if (!anchor) return { left: fallbackLeft, top: fallbackTop, maxHeight }
  const left = clamp(anchor.x - 18, 8, Math.max(8, vw - PANEL_W - 8))
  const below = anchor.y + GAP
  const above = anchor.y - maxHeight - GAP
  const top = below + maxHeight <= vh - 8 ? below : Math.max(8, above)
  return { left, top, maxHeight }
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
  /** 正在流式返回的正文：按增量追加，形成打字机效果 */
  const [streaming, setStreaming] = useState('')
  const [error, setError] = useState('')
  const listRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const aliveRef = useRef(true)
  const pos = placePanel(anchor)
  const followCount = thread.reduce((n, x) => n + (x.role === 'user' ? 1 : 0), 0)

  useEffect(() => {
    aliveRef.current = true
    inputRef.current?.focus()
    return () => {
      aliveRef.current = false
      abortRef.current?.abort()
    }
  }, [])

  // 新消息进来滚到底：聊天窗高度有限，自动跟到最后一条；流式增量也要跟着走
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
    // 先把用户的追问落盘：即使回答失败，记录与计数也不会丢
    onPersist({ thread: nextThread })
    const ac = new AbortController()
    abortRef.current = ac
    void followUpUnderstand({
      request,
      explanation: body,
      // 历史只带发送前的轮次；新问题单独作为 message 拼到末尾，避免重复一条用户消息
      thread,
      message: text,
      signal: ac.signal,
      // 模型每吐一段就追加一段；工具跳之间把不是答案的临时正文清掉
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
        // 先收掉流式气泡，再落正式轮次：避免「回答已出现但下面还闪一下正在回答」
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
        setError(err instanceof Error ? err.message : t('追问失败，请重试'))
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
      style={{ left: pos.left, top: pos.top, width: PANEL_W, maxHeight: pos.maxHeight }}
      role="dialog"
      aria-label={t('了解 · {0}', term)}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-start gap-2 border-b border-line px-3.5 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium text-ink">{t('了解 · {0}', term)}</div>
          <div className="mt-0.5 truncate text-[10.5px] text-ink-faint">
            {tabLabel}
            {followCount > 0 ? ` · ${t('{0} 条追问', followCount)}` : ''}
          </div>
        </div>
        <button
          type="button"
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-faint hover:bg-line hover:text-ink"
          title={t('关闭')}
          aria-label={t('关闭')}
          onClick={onClose}
        >
          <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.4">
            <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
          </svg>
        </button>
      </div>

      <div ref={listRef} className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-3.5 py-3">
        {/* 首次释义：ask 之外的第一条，也是后续追问共享的上下文 */}
        {body.trim() && (
          <div className="flex justify-start">
            <div className="max-w-[88%] rounded-lg rounded-tl-sm border border-line bg-paper px-2.5 py-2">
              <div
                className="moji-agent-md text-[12px] leading-relaxed text-ink"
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
                  ? 'max-w-[85%] rounded-lg rounded-tr-sm bg-seal px-2.5 py-2 text-[12px] leading-relaxed text-white'
                  : 'max-w-[88%] rounded-lg rounded-tl-sm border border-line bg-paper px-2.5 py-2'
              }
            >
              {turn.role === 'user' ? (
                <div className="whitespace-pre-wrap break-words">{turn.content}</div>
              ) : (
                <div
                  className="moji-agent-md text-[12px] leading-relaxed text-ink"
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
                  className="moji-agent-md text-[12px] leading-relaxed text-ink"
                  dangerouslySetInnerHTML={{ __html: renderNote(streaming) }}
                />
              ) : (
                <div className="flex items-center gap-1.5 text-[11px] text-ink-faint">
                  <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-seal" />
                  {t('正在回答…')}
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
            placeholder={t('输入追问，Enter 发送，Shift+Enter 换行')}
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
            {t('发送')}
          </button>
        </div>
        <div className="mt-1.5 text-[10px] text-ink-faint">{t('基于当前页签追问')}</div>
      </div>
    </div>
  )
}

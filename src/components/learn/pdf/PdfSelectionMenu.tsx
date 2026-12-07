/**
 * PDF 选中文字后的浮动菜单：了解 / 注解 / 询问 / 标记。
 *
 * 交互口径照网页页签的划词菜单：选中就浮在选区下方，点别处 / 滚动 / Esc 收起；
 * 「注解」「询问」会就地展开一个小输入区，不另开弹窗打断阅读。
 * 「了解」等一次轻量模型请求，结果先在这张卡里显示，同时由宿主存成 understand 标注。
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Highlighter,
  Loader2,
  MessageCircleQuestion,
  NotebookPen,
  Sparkles,
  X,
} from 'lucide-react'
import { useDismissOn } from '../../../lib/useDismiss'
import { t } from '../../../i18n'
import type { PdfMarkRect } from './pdfAnnotations'

export interface PdfSelection {
  text: string
  pageNum: number
  /** 选区在本页里的百分比矩形（可多行） */
  rects: PdfMarkRect[]
  /** 浮层的视口锚点（选区第一行左下角） */
  x: number
  y: number
  /** 从顶栏「询问」直接打开时，跳过菜单直接进输入态 */
  openMode?: 'menu' | 'ask'
}

interface Props {
  open: boolean
  selection: PdfSelection | null
  /** 选中的文字已经有标记时为 true，菜单显示「取消标记」 */
  marked: boolean
  onClose: () => void
  onUnderstand: (selection: PdfSelection) => Promise<string>
  onSaveNote: (selection: PdfSelection, body: string) => void
  onAsk: (selection: PdfSelection, question: string) => void
  onToggleMark: (selection: PdfSelection) => void
}

type Mode = 'menu' | 'note' | 'ask' | 'result'

const ITEM =
  'flex h-8 items-center gap-1.5 px-2 text-[11.5px] text-ink-soft transition hover:bg-seal/[0.07] hover:text-ink disabled:opacity-40'

export function PdfSelectionMenu({
  open,
  selection,
  marked,
  onClose,
  onUnderstand,
  onSaveNote,
  onAsk,
  onToggleMark,
}: Props) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [mode, setMode] = useState<Mode>('menu')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState('')
  const [note, setNote] = useState('')
  const [question, setQuestion] = useState('')

  useDismissOn({ onClose, scroll: true, resize: true, escape: true })

  // 换了一处选区：回到菜单态，清掉上一处的输入与结果
  useEffect(() => {
    setMode(selection?.openMode === 'ask' ? 'ask' : 'menu')
    setBusy(false)
    setError('')
    setResult('')
    setNote('')
    setQuestion('')
  }, [selection])

  // 输入区展开后卡片会变高/变宽；在绘制前重新夹进视口
  useLayoutEffect(() => {
    if (!open || !selection) return
    const el = ref.current
    if (!el) return
    const left = Math.min(selection.x, window.innerWidth - el.offsetWidth - 8)
    const top = Math.min(selection.y, window.innerHeight - el.offsetHeight - 8)
    el.style.left = Math.max(8, left) + 'px'
    el.style.top = Math.max(8, top) + 'px'
  }, [open, selection, mode, result, error])

  if (!open || !selection) return null

  const runUnderstand = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const text = await onUnderstand(selection)
      setResult(text)
      setMode('result')
    } catch (err) {
      setError(err instanceof Error ? err.message : t('了解失败，请重试'))
    } finally {
      setBusy(false)
    }
  }

  const saveNote = () => {
    if (!note.trim()) return
    onSaveNote(selection, note.trim())
    onClose()
  }

  const sendQuestion = () => {
    const q = question.trim()
    if (!q) return
    onAsk(selection, q)
    onClose()
  }

  return createPortal(
    <div
      ref={ref}
      role="menu"
      data-pdf-selection-menu=""
      onMouseDown={(e) => e.stopPropagation()}
      style={{ left: selection.x, top: selection.y }}
      className="moji-in-soft fixed z-[10000] w-[292px] max-w-[calc(100vw-16px)] rounded-lg border border-line-strong bg-card p-1 shadow-[0_12px_36px_rgba(31,27,23,0.24)]"
    >
      <div className="flex items-start gap-1 px-1.5 pb-1 pt-1">
        <p className="min-w-0 flex-1 line-clamp-2 text-[10.5px] leading-relaxed text-ink-faint">
          {selection.text}
        </p>
        <button
          type="button"
          onClick={onClose}
          className="-mr-0.5 -mt-0.5 shrink-0 p-0.5 text-ink-faint transition hover:text-ink"
          title={t('关闭')}
        >
          <X size={12} />
        </button>
      </div>

      {mode === 'menu' && (
        <div className="flex items-center border-t border-line/60 pt-1">
          <button
            type="button"
            role="menuitem"
            disabled={busy}
            onClick={() => void runUnderstand()}
            className={ITEM}
          >
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
            {t('了解')}
          </button>
          <button type="button" role="menuitem" onClick={() => setMode('note')} className={ITEM}>
            <NotebookPen size={13} />
            {t('注解')}
          </button>
          <button type="button" role="menuitem" onClick={() => setMode('ask')} className={ITEM}>
            <MessageCircleQuestion size={13} />
            {t('询问')}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onToggleMark(selection)
              onClose()
            }}
            className={`${ITEM} ${marked ? 'text-seal-deep' : ''}`}
          >
            <Highlighter size={13} />
            {marked ? t('取消标记') : t('标记')}
          </button>
        </div>
      )}

      {(mode === 'note' || mode === 'ask') && (
        <div className="border-t border-line/60 p-1.5">
          <textarea
            autoFocus
            value={mode === 'note' ? note : question}
            onChange={(e) => (mode === 'note' ? setNote(e.target.value) : setQuestion(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                if (mode === 'note') saveNote()
                else sendQuestion()
              }
            }}
            rows={3}
            placeholder={mode === 'note' ? t('写一条注解，Enter 保存') : t('就这段内容问点什么，Enter 发送')}
            className="w-full resize-none border border-line bg-paper/60 px-2 py-1.5 text-[12px] leading-relaxed text-ink outline-none focus:border-seal"
          />
          <div className="mt-1.5 flex items-center justify-end gap-1">
            <button
              type="button"
              onClick={() => setMode('menu')}
              className="h-7 px-2 text-[11.5px] text-ink-faint transition hover:text-ink"
            >
              {t('返回')}
            </button>
            <button
              type="button"
              onClick={mode === 'note' ? saveNote : sendQuestion}
              disabled={mode === 'note' ? !note.trim() : !question.trim()}
              className="h-7 bg-seal px-2.5 text-[11.5px] font-medium text-white transition hover:bg-seal-deep disabled:opacity-40"
            >
              {mode === 'note' ? t('保存') : t('发送')}
            </button>
          </div>
        </div>
      )}

      {mode === 'result' && (
        <div className="border-t border-line/60 px-2 py-2">
          <p className="max-h-[260px] overflow-y-auto whitespace-pre-wrap text-[12px] leading-relaxed text-ink">
            {result}
          </p>
          <div className="mt-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => setMode('menu')}
              className="h-7 px-1.5 text-[11px] text-ink-faint transition hover:text-ink"
            >
              {t('返回')}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="h-7 px-2 text-[11px] text-ink-soft transition hover:text-ink"
            >
              {t('知道了')}
            </button>
          </div>
        </div>
      )}

      {error && (
        <p className="border-t border-warn-deep/30 px-2 py-1.5 text-[11px] leading-relaxed text-warn-deep">
          {error}
        </p>
      )}
    </div>,
    document.body,
  )
}

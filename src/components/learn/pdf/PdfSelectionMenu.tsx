/**
 * PDF 选中文字后的浮动菜单：了解 / 注解 / 询问 / 标记。
 *
 * 交互口径照网页页签的划词菜单：选中就浮在选区下方，点别处 / 滚动 / Esc 收起；
 * 「注解」「询问」会就地展开一个小输入区，不另开弹窗打断阅读。
 * 「了解」等一次轻量模型请求，结果先在这张卡里显示，同时由宿主存成 understand 标注。
 *
 * 卡片本体是 shared/selectionMenuDefs 那套共享件的 React 渲染器（selection/SelectionMenuCard），
 * 与文档页同一张卡；这里只留 PDF 的状态机与定位。
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Loader2 } from 'lucide-react'
import { useDismissOn } from '../../../lib/useDismiss'
import { t } from '../../../i18n'
import { builtinSelectionItems } from '../../../../shared/selectionMenuDefs'
import { SelectionIcon, SelectionMenuCard } from '../selection/SelectionMenuCard'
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

  // 动作行：顺序 / 图标形状来自共享定义，这里只给「点了做什么」与 PDF 自己的忙碌态
  const items =
    mode === 'menu'
      ? builtinSelectionItems({ understand: true }).map((def) => ({
          key: def.key,
          label: def.key === 'mark' && marked ? t(def.labelMarked ?? def.label) : t(def.label),
          icon:
            def.key === 'understand' && busy ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <SelectionIcon paths={def.paths} />
            ),
          disabled: def.key === 'understand' ? busy : false,
          accent: def.key === 'mark' && marked,
          onClick: () => {
            if (def.key === 'understand') {
              void runUnderstand()
              return
            }
            if (def.key === 'note') {
              setMode('note')
              return
            }
            if (def.key === 'ask') {
              setMode('ask')
              return
            }
            onToggleMark(selection)
            onClose()
          },
        }))
      : undefined

  return createPortal(
    <div
      ref={ref}
      data-pdf-selection-menu=""
      onMouseDown={(e) => e.stopPropagation()}
      style={{ left: selection.x, top: selection.y }}
      className="moji-in-soft fixed z-[10000] max-w-[calc(100vw-16px)]"
    >
      <SelectionMenuCard
        text={selection.text}
        onClose={onClose}
        // PDF 页没有挂数字键监听，不显示「按 1」这种按了没反应的提示
        showHotkeys={false}
        className="max-w-[calc(100vw-16px)]"
        items={items}
        editor={
          mode === 'note' || mode === 'ask'
            ? {
                value: mode === 'note' ? note : question,
                placeholder:
                  mode === 'note' ? t('写一条注解，Enter 保存') : t('就这段内容问点什么，Enter 发送'),
                onChange: mode === 'note' ? setNote : setQuestion,
                onEnter: mode === 'note' ? saveNote : sendQuestion,
                onEscape: () => setMode('menu'),
                onSubmit: mode === 'note' ? saveNote : sendQuestion,
                onCancel: () => setMode('menu'),
                submitLabel: mode === 'note' ? t('保存') : t('发送'),
                submitDisabled: mode === 'note' ? !note.trim() : !question.trim(),
              }
            : undefined
        }
        result={
          mode === 'result'
            ? {
                body: result,
                onBack: () => setMode('menu'),
                onDone: onClose,
              }
            : undefined
        }
        error={error || undefined}
      />
    </div>,
    document.body,
  )
}

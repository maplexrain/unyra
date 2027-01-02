/**
 * Secondary page opened by clicking a question in the bank: full-viewport whiteboard with the
 * question pinned at the top-left and a horizontal drawing toolbar at the bottom (select /
 * pen / highlighter, color palette, undo / redo / clear).
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  Highlighter,
  MousePointer2,
  PenLine,
  Redo2,
  Shapes,
  Trash2,
  Undo2,
} from 'lucide-react'
import type { QuestionBankItem } from '../../../learn/types/questionBank'
import { t } from '../../../i18n'
import QuestionBankBody from './QuestionBankBody'
import { questionTypeLabel } from './questionBankType'
import WhiteboardSurface from './WhiteboardSurface'
import {
  WHITEBOARD_PALETTE,
  type WhiteboardColor,
  type WhiteboardStroke,
  type WhiteboardTool,
} from './whiteboardModel'
import { loadWhiteboardStrokes, saveWhiteboardStrokes } from './whiteboardStorage'

const HISTORY_LIMIT = 50

interface WhiteboardHistory {
  strokes: WhiteboardStroke[]
  past: WhiteboardStroke[][]
  future: WhiteboardStroke[][]
}

export interface QuestionWhiteboardProps {
  goalId: string
  question: QuestionBankItem
  onBack: () => void
}

const TOOL_ITEMS: { id: WhiteboardTool; label: string; icon: ReactNode }[] = [
  { id: 'select', label: 'Select', icon: <MousePointer2 size={14} /> },
  { id: 'pen', label: 'Pen', icon: <PenLine size={14} /> },
  { id: 'highlighter', label: 'Highlighter', icon: <Highlighter size={14} /> },
]

function iconButtonClass(disabled: boolean): string {
  return (
    'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors ' +
    (disabled
      ? 'cursor-not-allowed text-ink-faint/45'
      : 'text-ink-soft hover:bg-paper hover:text-ink-strong')
  )
}

export default function QuestionWhiteboard({ goalId, question, onBack }: QuestionWhiteboardProps) {
  const [history, setHistory] = useState<WhiteboardHistory>(() => ({
    strokes: loadWhiteboardStrokes(goalId, question.id),
    past: [],
    future: [],
  }))
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const activeSelectedIds = useMemo(() => {
    const existing = new Set(history.strokes.map((stroke) => stroke.id))
    return selectedIds.filter((id) => existing.has(id))
  }, [history.strokes, selectedIds])
  const [tool, setTool] = useState<WhiteboardTool>('pen')
  const [penColor, setPenColor] = useState<WhiteboardColor>('ink')
  const [highlighterColor, setHighlighterColor] = useState<WhiteboardColor>('amber')
  const [shapeAssist, setShapeAssist] = useState(true)

  useEffect(() => {
    saveWhiteboardStrokes(goalId, question.id, history.strokes)
  }, [goalId, question.id, history.strokes])

  const mutateStrokes = useCallback(
    (updater: (strokes: WhiteboardStroke[]) => WhiteboardStroke[] | null) => {
      setHistory((current) => {
        const next = updater(current.strokes)
        if (!next || next === current.strokes) return current
        return {
          strokes: next,
          past: [...current.past, current.strokes].slice(-HISTORY_LIMIT),
          future: [],
        }
      })
    },
    [],
  )

  const commitStrokes = useCallback(
    (next: WhiteboardStroke[]) => {
      mutateStrokes((current) => (current === next ? null : next))
    },
    [mutateStrokes],
  )

  const undo = useCallback(() => {
    setHistory((current) => {
      if (current.past.length === 0) return current
      const previous = current.past[current.past.length - 1]
      return {
        strokes: previous,
        past: current.past.slice(0, -1),
        future: [current.strokes, ...current.future].slice(0, HISTORY_LIMIT),
      }
    })
  }, [])

  const redo = useCallback(() => {
    setHistory((current) => {
      if (current.future.length === 0) return current
      const next = current.future[0]
      return {
        strokes: next,
        past: [...current.past, current.strokes].slice(-HISTORY_LIMIT),
        future: current.future.slice(1),
      }
    })
  }, [])

  const deleteSelected = useCallback(() => {
    if (activeSelectedIds.length === 0) return
    const remove = new Set(activeSelectedIds)
    setSelectedIds([])
    mutateStrokes((current) => {
      const next = current.filter((stroke) => !remove.has(stroke.id))
      return next.length === current.length ? null : next
    })
  }, [activeSelectedIds, mutateStrokes])

  const clearBoard = useCallback(() => {
    setSelectedIds([])
    mutateStrokes((current) => (current.length === 0 ? null : []))
  }, [mutateStrokes])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return
      }
      const mod = event.metaKey || event.ctrlKey
      const key = event.key.toLowerCase()
      if (mod && key === 'z') {
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
        return
      }
      if (mod && key === 'y') {
        event.preventDefault()
        redo()
        return
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && activeSelectedIds.length > 0) {
        event.preventDefault()
        deleteSelected()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeSelectedIds, deleteSelected, redo, undo])

  const chooseTool = useCallback((next: WhiteboardTool) => {
    setTool(next)
    if (next !== 'select') setSelectedIds([])
  }, [])

  const chooseColor = useCallback(
    (color: WhiteboardColor) => {
      if (tool === 'highlighter') {
        setHighlighterColor(color)
        return
      }
      setPenColor(color)
      if (tool === 'select') {
        setSelectedIds([])
        setTool('pen')
      }
    },
    [tool],
  )

  const activeColor = tool === 'highlighter' ? highlighterColor : penColor
  const canUndo = history.past.length > 0
  const canRedo = history.future.length > 0
  const canClear = history.strokes.length > 0

  return (
    <div
      className="qb-whiteboard-surface relative h-full w-full overflow-hidden"
      data-question-whiteboard={question.id}
      data-whiteboard-tool={tool}
      data-whiteboard-strokes={history.strokes.length}
      data-whiteboard-selected={activeSelectedIds.length}
    >
      <WhiteboardSurface
        strokes={history.strokes}
        selectedIds={activeSelectedIds}
        tool={tool}
        penColor={penColor}
        highlighterColor={highlighterColor}
        autoCorrectShapes={shapeAssist}
        onSelectedIdsChange={setSelectedIds}
        onCommitStrokes={commitStrokes}
      />

      <div className="pointer-events-none absolute left-4 top-4 z-10 w-[min(440px,calc(100vw-2rem))]">
        <div
          data-whiteboard-question
          className="pointer-events-auto max-h-[min(48vh,460px)] overflow-y-auto rounded-xl border border-line/70 bg-card/95 p-3.5 shadow-[0_8px_24px_-14px_rgba(31,27,23,0.32)]"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-whiteboard-back
              onClick={onBack}
              aria-label={t('Back to question bank')}
              title={t('Back to question bank')}
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-line/70 bg-paper/60 text-ink-soft transition-colors hover:border-seal/40 hover:text-seal-deep"
            >
              <ArrowLeft size={13} />
            </button>
            <span className="rounded bg-seal/10 px-1.5 py-0.5 text-[10px] font-medium text-seal-deep">
              {questionTypeLabel(question.type)}
            </span>
            {question.tags.map((tag) => (
              <span
                key={tag}
                className="rounded bg-line/45 px-1.5 py-0.5 text-[10px] text-ink-soft"
              >
                #{tag}
              </span>
            ))}
          </div>
          <QuestionBankBody item={question} />
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-5 z-10 flex justify-center px-4">
        <div
          role="toolbar"
          aria-label={t('Whiteboard tools')}
          data-whiteboard-toolbar
          className="pointer-events-auto flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-line/80 bg-card/95 px-2 py-1.5 shadow-[0_8px_24px_-12px_rgba(31,27,23,0.38)]"
        >
          {TOOL_ITEMS.map((item) => {
            const active = tool === item.id
            return (
              <button
                key={item.id}
                type="button"
                data-whiteboard-tool={item.id}
                data-active={active ? 'true' : undefined}
                aria-pressed={active}
                onClick={() => chooseTool(item.id)}
                className={
                  'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[11.5px] font-medium transition-colors ' +
                  (active
                    ? 'bg-seal/15 text-seal-deep'
                    : 'text-ink-soft hover:bg-paper hover:text-ink-strong')
                }
              >
                {item.icon}
                <span>{t(item.label)}</span>
              </button>
            )
          })}
          <span className="mx-1 h-5 w-px shrink-0 bg-line/80" />
          <button
            type="button"
            data-whiteboard-shape-assist
            data-active={shapeAssist ? 'true' : undefined}
            aria-pressed={shapeAssist}
            aria-label={t('Auto-correct lines and circles')}
            title={t('Auto-correct lines and circles')}
            onClick={() => setShapeAssist((value) => !value)}
            className={
              'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-medium transition-colors ' +
              (shapeAssist
                ? 'bg-seal/15 text-seal-deep'
                : 'text-ink-soft hover:bg-paper hover:text-ink-strong')
            }
          >
            <Shapes size={14} />
            <span>{t('Shape assist')}</span>
          </button>
          <span className="mx-1 h-5 w-px shrink-0 bg-line/80" />
          {WHITEBOARD_PALETTE.map((entry) => {
            const active = activeColor === entry.id
            return (
              <button
                key={entry.id}
                type="button"
                data-whiteboard-color={entry.id}
                data-active={active ? 'true' : undefined}
                aria-pressed={active}
                aria-label={t(entry.label)}
                title={t(entry.label)}
                onClick={() => chooseColor(entry.id)}
                className={
                  'flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition-colors ' +
                  (active
                    ? 'border-seal ring-1 ring-seal/70'
                    : 'border-transparent hover:bg-paper')
                }
              >
                <span
                  className="h-4 w-4 rounded-full border border-line-strong/40"
                  style={{
                    backgroundColor: entry.swatch,
                    opacity: tool === 'highlighter' ? 0.55 : 1,
                  }}
                />
              </button>
            )
          })}
          <span className="mx-1 h-5 w-px shrink-0 bg-line/80" />
          <button
            type="button"
            data-whiteboard-action="undo"
            disabled={!canUndo}
            onClick={undo}
            aria-label={t('Undo')}
            title={t('Undo')}
            className={iconButtonClass(!canUndo)}
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            data-whiteboard-action="redo"
            disabled={!canRedo}
            onClick={redo}
            aria-label={t('Redo')}
            title={t('Redo')}
            className={iconButtonClass(!canRedo)}
          >
            <Redo2 size={14} />
          </button>
          <button
            type="button"
            data-whiteboard-action="clear"
            disabled={!canClear}
            onClick={clearBoard}
            aria-label={t('Clear whiteboard')}
            title={t('Clear whiteboard')}
            className={iconButtonClass(!canClear)}
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * 「注解统计」的悬浮 tip：鼠标经过工具栏上那枚按钮就弹出，移开（或点进别处）收起。
 *
 * 它**不是**一整列面板：只是挨着按钮的一张卡片，列出这一份文档 / 这一页上的
 * 全部标注（色点、词条、类型、两行摘要），点条目定位、垃圾桶删除。
 * 文档页与网页页签共用（区别只在按钮跟着哪条工具条长，见 variant）。
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Annotation } from '../../learn/types'
import { t } from '../../i18n'

/** 鼠标离开按钮与卡片之后再等这么久才算真离开（两段之间的空隙不该让 tip 闪没） */
const LEAVE_GRACE_MS = 180

export function AnnotStatsIcon({ size = 16 }: { size?: number }): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 4.2h12M3 9h12M3 13.8h7" />
      <circle cx="14" cy="13.8" r="1.6" />
    </svg>
  )
}

function IconTrash(): ReactNode {
  return (
    <svg width="13" height="13" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3.5 5.2h11M7 5.2V3.6h4v1.6M5 5.2l.7 9.2h6.6l.7-9.2" />
      <path d="M7.6 8v4M10.4 8v4" />
    </svg>
  )
}

/** 三种标注一个颜色（与网页 DOM 标注、文档页高亮同一套色感） */
function kindOf(a: Annotation): 'mark' | 'note' | 'understand' {
  if (a.kind === 'understand') return 'understand'
  return a.body ? 'note' : 'mark'
}

const KIND_META: Record<'mark' | 'note' | 'understand', { label: string; color: string }> = {
  mark: { label: '标记', color: '255,208,64' },
  note: { label: '注解', color: '70,150,235' },
  understand: { label: '了解', color: '60,190,120' },
}

export interface AnnotStatsTipProps {
  annotations: Annotation[]
  onLocate: (a: Annotation) => void
  onDelete: (a: Annotation) => void
}

/** 卡片本体（宽度 300，高度封顶后自己滚） */
export function AnnotStatsTip({ annotations, onLocate, onDelete }: AnnotStatsTipProps) {
  const total = annotations.length
  return (
    <div
      role="tooltip"
      data-annot-tip=""
      className="absolute left-full top-0 z-30 ml-2 flex w-[300px] flex-col rounded-none border border-line-strong/80 bg-card/95 shadow-xl backdrop-blur select-none animate-in fade-in zoom-in-95 duration-150"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-line/60 px-3 py-2">
        <span className="text-[12px] font-semibold tracking-wide text-ink-strong">{t('注解统计')}</span>
        <span className="text-[10.5px] tabular-nums text-ink-faint">{t('共 {0} 条', total)}</span>
      </div>

      {total === 0 ? (
        <p className="px-3 py-4 text-center text-[11.5px] leading-relaxed text-ink-faint">
          {t('这一页还没有标记。划选文字，用浮动菜单加一条。')}
        </p>
      ) : (
        <ul className="max-h-[min(60vh,420px)] flex-1 overflow-y-auto py-1">
          {annotations.map((a, i) => {
            const meta = KIND_META[kindOf(a)]
            return (
              <li key={`${a.term}#${a.occurrence ?? 0}#${i}`} className="group relative">
                <button
                  type="button"
                  onClick={() => onLocate(a)}
                  title={t('定位到这一处')}
                  className="flex w-full items-start gap-2 px-3 py-1.5 pr-8 text-left transition hover:bg-seal/[0.06]"
                >
                  <span
                    aria-hidden
                    className="mt-[3px] h-2 w-2 shrink-0 rounded-sm"
                    style={{ background: `rgba(${meta.color},0.85)` }}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-1.5">
                      <span className="truncate text-[12px] font-medium text-ink-strong">{a.term}</span>
                      <span className="shrink-0 text-[10px] text-ink-faint">{t(meta.label)}</span>
                    </span>
                    {a.body && (
                      <span className="mt-0.5 line-clamp-2 block text-[11px] leading-relaxed text-ink-soft">{a.body}</span>
                    )}
                  </span>
                </button>
                <button
                  type="button"
                  title={t('删除这一条')}
                  onClick={(e) => {
                    e.stopPropagation()
                    onDelete(a)
                  }}
                  className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-md text-ink-faint opacity-0 transition hover:bg-seal/10 hover:text-seal-deep group-hover:opacity-100 focus:opacity-100"
                >
                  <IconTrash />
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

export interface AnnotStatsButtonProps {
  annotations: Annotation[]
  onLocate: (a: Annotation) => void
  onDelete: (a: Annotation) => void
  /** doc＝文档页那条直角竖工具条；rail＝网页页签那条 40px 栏 */
  variant: 'doc' | 'rail'
}

/**
 * 工具栏上的那一枚：悬停出 tip，不显示条数（用户口径：按钮上不要数字）。
 */
export function AnnotStatsButton({ annotations, onLocate, onDelete, variant }: AnnotStatsButtonProps) {
  const [open, setOpen] = useState(false)
  const leaveTimer = useRef<number | undefined>(undefined)

  useEffect(
    () => () => {
      if (leaveTimer.current !== undefined) window.clearTimeout(leaveTimer.current)
    },
    [],
  )

  const openNow = () => {
    if (leaveTimer.current !== undefined) {
      window.clearTimeout(leaveTimer.current)
      leaveTimer.current = undefined
    }
    setOpen(true)
  }

  /** 真要离开才收：从按钮挪到卡片上时不能断 */
  const closeSoon = () => {
    if (leaveTimer.current !== undefined) return
    leaveTimer.current = window.setTimeout(() => {
      leaveTimer.current = undefined
      setOpen(false)
    }, LEAVE_GRACE_MS)
  }

  return (
    <div className="relative" onMouseEnter={openNow} onMouseLeave={closeSoon}>
      <button
        type="button"
        title={t('注解统计：鼠标停留查看这一份的全部标注')}
        aria-expanded={open}
        onClick={openNow}
        className={
          variant === 'doc'
            ? 'relative flex h-8 w-8 items-center justify-center rounded-none border border-transparent text-ink-soft transition hover:bg-line/50 hover:text-ink'
            : 'relative flex h-7 w-7 items-center justify-center rounded-md text-ink-soft transition hover:bg-line/60 hover:text-ink'
        }
      >
        <AnnotStatsIcon size={variant === 'doc' ? 15 : 16} />
      </button>
      {open && <AnnotStatsTip annotations={annotations} onLocate={onLocate} onDelete={onDelete} />}
    </div>
  )
}

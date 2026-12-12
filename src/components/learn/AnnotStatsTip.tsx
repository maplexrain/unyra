/**
 * 「注解统计」的悬浮 tip：鼠标经过工具栏上那枚按钮就弹出，移开（或点进别处）收起。
 *
 * 它**不是**一整列面板：只是挨着按钮的一张卡片，列出这一份文档 / 这一页上的
 * 全部标注（色条、词条、两行摘要），点条目定位、笔修改、垃圾桶删除；
 * 列表按类型分 tab，一次只显示一种，行尾不再重复类型徽章。
 * 文档页与网页页签共用（区别只在按钮跟着哪条工具条长，见 variant）。
 *
 * 质感全部在 styles/annotation.css 的 .annot-* 里：三种标注各一个 `--k`，
 * 底色与文字色都由它 color-mix 出来，跟着主题走，这里只挂类名。
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { Annotation } from '../../learn/types'
import { annotationDomKey } from '../../learn/annotationModel'
import { t } from '../../i18n'
import { renderInline } from '../../lib/markdown'

/** 鼠标离开按钮与卡片之后再等这么久才算真离开（两段之间的空隙不该让 tip 闪没） */
const LEAVE_GRACE_MS = 480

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

function IconPencil(): ReactNode {
  return (
    <svg width="13" height="13" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="m4 13.9.7-3.3 7.1-7.1 2.6 2.6-7.1 7.1-3.3.7Z" />
      <path d="m10.8 4.5 2.7 2.7" />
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

type AnnotKind = 'mark' | 'note' | 'understand'

/** 三种标注一个颜色（与网页 DOM 标注、文档页高亮同一套色感） */
function kindOf(a: Annotation): AnnotKind {
  if (a.kind === 'understand') return 'understand'
  return (a.body ?? '').trim() ? 'note' : 'mark'
}

const KINDS: AnnotKind[] = ['mark', 'note', 'understand']
const KIND_LABEL: Record<AnnotKind, string> = { mark: '标记', note: '注解', understand: '了解' }

/** 拓扑卡上那枚按钮的弹出锚点（单位：平面内部像素，已经除掉相机缩放） */
interface CardAnchor {
  side: 'right' | 'left'
  /** 从按钮外沿到卡片外沿的距离 + 一段空隙：躲过伸出去的出线把手 */
  offset: number
  /** 卡片顶边相对按钮顶边的偏移：让面板顶边与卡片顶边齐平 */
  top: number
}

/** 面板与卡片之间的空隙：卡片右缘往外留这么多，面板才压不到出线把手 */
const CARD_GAP = 16

/**
 * 拓扑卡上的统计面板锚在**卡片右上角**，不是按钮右沿：
 * 按钮贴着卡片右缘，从它右沿弹出去会正好压在卡片边框与出线把手上，顶边也和卡片对不齐。
 * 这里量一次真实几何（getBoundingClientRect 给的是屏幕像素，除以相机缩放换回平面内部坐标）。
 */
function measureCardAnchor(button: HTMLButtonElement): CardAnchor | null {
  const wrap = button.parentElement
  const card = button.closest<HTMLElement>('[data-node-id]')
  if (!wrap || !card) return null
  const b = button.getBoundingClientRect()
  const c = card.getBoundingClientRect()
  const zoom = wrap.offsetWidth > 0 ? b.width / wrap.offsetWidth : 1
  const side = b.right + 308 > window.innerWidth ? 'left' : 'right'
  return {
    side,
    offset: (side === 'right' ? c.right - b.right : b.left - c.left) / zoom + CARD_GAP,
    top: (c.top - b.top) / zoom,
  }
}

export interface AnnotStatsTipProps {
  annotations: Annotation[]
  onLocate: (a: Annotation) => void
  /** 修改这一条：文档 / 网页页签里直接开编辑框；拓扑卡会先开页再由页面消费 */
  onEdit?: (a: Annotation) => void
  /** 不给就只读：拓扑卡上的统计列表不直接改原文数据 */
  onDelete?: (a: Annotation) => void
  /** 卡片在画布右侧时向左弹，避免列表被视口裁掉 */
  side?: 'right' | 'left'
  /** 挂在哪种工具条上：文档页那条是直角的，卡片跟着收一点圆角 */
  variant?: 'doc' | 'rail' | 'card'
  /** fixed 定位的调用方可以覆盖整张卡片的定位类名 */
  className?: string
  /** 覆盖定位（拓扑卡那枚按钮用实测坐标把它贴到卡片右上角，见 AnnotStatsButton） */
  style?: CSSProperties
  /** 鼠标进入 / 离开 tip：按钮外层用它把「从按钮挪到卡片」这段路接上 */
  onHoverStart?: () => void
  onHoverEnd?: () => void
}

/** 卡片本体（文档 / 网页 300，拓扑卡 288；高度封顶后自己滚） */
export function AnnotStatsTip({
  annotations,
  onLocate,
  onEdit,
  onDelete,
  side = 'right',
  variant = 'rail',
  className,
  style,
  onHoverStart,
  onHoverEnd,
}: AnnotStatsTipProps) {
  const total = annotations.length
  const counts = KINDS.map((kind) => ({
    kind,
    n: annotations.filter((a) => kindOf(a) === kind).length,
  }))
  const firstKind = counts.find((row) => row.n > 0)?.kind ?? 'mark'
  const [activeKind, setActiveKind] = useState<AnnotKind>(firstKind)

  const shownKind = counts.some((row) => row.kind === activeKind && row.n > 0) ? activeKind : firstKind
  const visible = annotations.filter((a) => kindOf(a) === shownKind)

  const renderRow = (a: Annotation, i: number): ReactNode => {
    const kind = kindOf(a)
    // 只有真正的「注解」有正文可改；标记和「了解」是另一种语义，不提供改写入口
    const canEdit = !!onEdit && kind === 'note'
    const rowHasActions = canEdit || !!onDelete
    return (
      <li key={`${annotationDomKey(a)}#${i}`} className="group relative">
        <button
          type="button"
          onClick={() => onLocate(a)}
          title={a.body ? `${a.term}\n${a.body}` : t('定位到这一处')}
          aria-label={a.body ? t('定位到「{0}」：{1}', a.term, a.body) : t('定位到这一处')}
          className={`annot-row annot-k-${kind} ${rowHasActions ? 'has-actions' : ''}`}
        >
          <span aria-hidden className="annot-row-bar" />
          <span className="annot-row-main">
            <span className="annot-row-head">
              <span className="annot-row-term">{a.term}</span>
              {a.pageNum ? (
                <span className="annot-page-chip shrink-0" title={t('第 {0} 页', a.pageNum)}>
                  P{a.pageNum}
                </span>
              ) : null}
            </span>
            {a.body && (
              <span
                className="annot-row-body"
                dangerouslySetInnerHTML={{ __html: renderInline(a.body) }}
              />
            )}
          </span>
        </button>
        {rowHasActions && (
          <span className="annot-row-actions">
            {canEdit && (
              <button
                type="button"
                title={t('修改注解')}
                aria-label={t('修改注解：{0}', a.term)}
                onClick={(e) => {
                  e.stopPropagation()
                  onEdit(a)
                }}
                className="annot-row-action annot-row-edit"
              >
                <IconPencil />
              </button>
            )}
            {onDelete && (
              <button
                type="button"
                title={t('删除这一条')}
                aria-label={t('删除这一条：{0}', a.term)}
                onClick={(e) => {
                  e.stopPropagation()
                  onDelete(a)
                }}
                className="annot-row-action annot-row-del"
              >
                <IconTrash />
              </button>
            )}
          </span>
        )}
      </li>
    )
  }

  return (
    <div
      role="tooltip"
      data-annot-tip=""
      onMouseEnter={onHoverStart}
      onMouseLeave={onHoverEnd}
      className={
        className ??
        `annot-tip ${variant === 'doc' ? 'is-doc' : ''} absolute top-0 z-30 flex w-[300px] flex-col select-none ${
          side === 'left' ? 'right-full mr-2' : 'left-full ml-2'
        }`
      }
      style={style}
    >
      <div className="annot-tip-head">
        <span className="annot-tip-icon">
          <AnnotStatsIcon size={13} />
        </span>
        <span className="annot-tip-title">{t('注解统计')}</span>
        <span className="annot-tip-count">{t('共 {0} 条', total)}</span>
      </div>

      {total > 0 && (
        <div className="annot-tip-tabs" role="tablist" aria-label={t('按类型筛选标注')}>
          {counts.map((row) => (
            <button
              key={row.kind}
              type="button"
              role="tab"
              aria-selected={shownKind === row.kind}
              disabled={row.n === 0}
              onClick={() => setActiveKind(row.kind)}
              className={`annot-tab annot-k-${row.kind} ${shownKind === row.kind ? 'is-active' : ''}`}
            >
              <span>{t(KIND_LABEL[row.kind])}</span>
              <span className="annot-tab-n">{row.n}</span>
            </button>
          ))}
        </div>
      )}

      {total === 0 ? (
        <p className="annot-tip-empty">{t('这一页还没有标记。划选文字，用浮动菜单加一条。')}</p>
      ) : (
        <ul className="annot-tip-list">{visible.map((a, i) => renderRow(a, i))}</ul>
      )}
    </div>
  )
}

export interface AnnotStatsButtonProps {
  annotations: Annotation[]
  onLocate: (a: Annotation) => void
  /** 修改这一条：文档 / 网页页签里直接开编辑框；拓扑卡会先开页再让页面消费 */
  onEdit?: (a: Annotation) => void
  /** 不给就只读（拓扑卡） */
  onDelete?: (a: Annotation) => void
  /** doc＝文档页那条直角竖工具条；rail＝网页页签那条 40px 栏；card＝拓扑卡标题行的小圆角入口 */
  variant: 'doc' | 'rail' | 'card'
}

/**
 * 工具栏上的那一枚：悬停出 tip。文档 / 网页工具栏不显示条数；拓扑卡入口显示条数，
 * 并在靠近右边界时把列表向左弹。
 */
export function AnnotStatsButton({ annotations, onLocate, onEdit, onDelete, variant }: AnnotStatsButtonProps) {
  const [open, setOpen] = useState(false)
  const [side, setSide] = useState<'right' | 'left'>('right')
  /** 拓扑卡上的锚点：贴着**卡片**右上角（而不是按钮右沿），见 measureCardAnchor */
  const [cardAnchor, setCardAnchor] = useState<CardAnchor | null>(null)
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const leaveTimer = useRef<number | undefined>(undefined)

  useEffect(
    () => () => {
      if (leaveTimer.current !== undefined) window.clearTimeout(leaveTimer.current)
    },
    [],
  )

  const cancelClose = () => {
    if (leaveTimer.current !== undefined) {
      window.clearTimeout(leaveTimer.current)
      leaveTimer.current = undefined
    }
  }

  const openNow = () => {
    cancelClose()
    if (variant === 'card' && buttonRef.current) {
      const anchor = measureCardAnchor(buttonRef.current)
      setSide(anchor?.side ?? (buttonRef.current.getBoundingClientRect().right + 308 > window.innerWidth ? 'left' : 'right'))
      setCardAnchor(anchor)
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

  /** 修改后把 tip 收起，避免输入框和统计卡同时压在原文上 */
  const editAndClose = onEdit
    ? (a: Annotation) => {
        setOpen(false)
        onEdit(a)
      }
    : undefined

  return (
    <div className="relative" onMouseEnter={openNow} onMouseLeave={closeSoon}>
      <button
        ref={buttonRef}
        type="button"
        title={t('注解统计：鼠标停留查看这一份的全部标注')}
        aria-label={t('注解统计：共 {0} 条', annotations.length)}
        aria-expanded={open}
        onClick={openNow}
        onMouseEnter={openNow}
        className={
          variant === 'doc'
            ? 'relative flex h-8 w-8 items-center justify-center rounded-none border border-transparent text-ink-soft transition hover:bg-line/50 hover:text-ink'
            : variant === 'card'
              ? 'relative flex h-6 w-max items-center justify-center gap-1 rounded-md px-1.5 text-ink-soft transition hover:bg-seal/10 hover:text-seal'
              : 'relative flex h-7 w-7 items-center justify-center rounded-md text-ink-soft transition hover:bg-line/60 hover:text-ink'
        }
      >
        <AnnotStatsIcon size={variant === 'doc' ? 15 : 12} />
        {variant === 'card' && annotations.length > 0 && (
          <span className="text-[10px] font-medium tabular-nums leading-none">{annotations.length}</span>
        )}
      </button>
      {open && (
        <AnnotStatsTip
          annotations={annotations}
          onLocate={onLocate}
          onEdit={editAndClose}
          onDelete={onDelete}
          onHoverStart={cancelClose}
          onHoverEnd={closeSoon}
          side={variant === 'card' ? side : 'right'}
          variant={variant}
          className={
            cardAnchor
              ? `annot-tip is-card ${cardAnchor.side === 'left' ? 'is-left' : ''} absolute z-30 flex w-[300px] flex-col select-none`
              : undefined
          }
          style={
            cardAnchor
              ? {
                  top: cardAnchor.top,
                  ...(cardAnchor.side === 'right'
                    ? { left: `calc(100% + ${cardAnchor.offset}px)` }
                    : { right: `calc(100% + ${cardAnchor.offset}px)` }),
                }
              : undefined
          }
        />
      )}
    </div>
  )
}

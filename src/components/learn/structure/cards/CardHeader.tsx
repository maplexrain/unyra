/**
 * 卡片头部：类型徽章（含自绘小图标）+ 站点 logo + 标题（点它打开）+ 注解统计 / 笔记字数。
 *
 * 高度**必须**等于 OUTLINE_HEAD：目标项圆点的 y 是按这个常量算的
 * （slotAnchorY = OUTLINE_HEAD + 行号 × 行高），这里一旦改成 minHeight 或加 padding，
 * 圆点就会和它那一行错开——真错过一次。
 */

import type { Annotation } from '../../../../learn/types'
import type { NodeKind } from '../../../../learn/v4/types'
import type { ChannelReply, ChannelResult } from '../canvasTypes'
import { kindLabel } from '../../../../learn/v4/registry'
import { t } from '../../../../i18n'
import { AnnotStatsButton } from '../../AnnotStatsTip'
import { FileTypeIcon } from '../../FileTypeIcon'
import { KindIcon } from '../CanvasChrome'
import { OUTLINE_HEAD, CARD_META_ROW, fileTypeLabelOf, type CardView } from '../structureView'
import { memo, useRef, useState } from 'react'
import { Pencil } from 'lucide-react'

function cardDate(ts?: number): string {
  if (!ts) return ''
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`
}

/** 标题下方的元信息：tags + 创建时间。 */
export const CardMeta = memo(function CardMeta({ card }: { card: CardView }) {
  const tags = card.tags ?? []
  const visible = tags.slice(0, 3)
  const date = cardDate(card.createdAt)
  return (
    <div
      className="flex shrink-0 items-center gap-1.5 overflow-hidden px-3 pb-1 text-[9px] leading-none text-ink-faint"
      style={{ height: CARD_META_ROW }}
    >
      <span className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
        {visible.map((tag) => (
          <span
            key={tag}
            title={tag}
            className="max-w-[74px] shrink-0 truncate rounded-sm bg-seal/[0.07] px-1 py-0.5 text-seal-deep"
          >
            #{tag}
          </span>
        ))}
        {tags.length > visible.length && <span className="shrink-0 text-ink-faint/75">+{tags.length - visible.length}</span>}
      </span>
      {date && <span className="shrink-0 tabular-nums text-ink-faint/80">{date}</span>}
    </div>
  )
})

export interface CardHeaderProps {
  card: CardView
  /** 徽章与色调按哪个类型画（文件卡绑了网址就按网页画） */
  tone: NodeKind
  /** 网页节点：标题前放站点 logo，title 里带上地址 */
  isWebNode: boolean
  annotations: Annotation[]
  showAnnotStats: boolean
  /** 点注解统计里的某一条：先排定位/编辑请求，再开页让原文消费 */
  onOpenAnnotation: (card: CardView, annotation: Annotation, action: 'locate' | 'edit') => void
  /** 标题后的铅笔：通用改名（文件节点会连同真实文件一起改，所以可能是异步） */
  onRenameNode?: (nodeUuid: string, title: string) => ChannelReply
  onToast?: (msg: string) => void
}

export const CardHeader = memo(function CardHeader({
  card,
  tone,
  isWebNode,
  annotations,
  showAnnotStats,
  onOpenAnnotation,
  onRenameNode,
  onToast,
}: CardHeaderProps) {
  const onLocate = (a: Annotation): void => onOpenAnnotation(card, a, 'locate')
  const onEdit = (a: Annotation): void => onOpenAnnotation(card, a, 'edit')
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(card.title)
  const cancelEditRef = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const fileIconName =
    card.file?.viewer === 'superdoc'
      ? 'a.superdoc.html'
      : card.file?.viewer === 'classroom'
        ? 'a.lesson.xml'
        : card.file?.viewer === 'exam'
          ? 'a.exam.xml'
          : card.file?.url || card.title || 'a.file'

  const beginEdit = (e: React.MouseEvent<HTMLButtonElement>): void => {
    e.stopPropagation()
    cancelEditRef.current = false
    setDraft(card.title)
    setEditing(true)
  }

  const commitEdit = (): void => {
    const next = draft.trim()
    setEditing(false)
    if (!next || next === card.title) {
      setDraft(card.title)
      return
    }
    const r = onRenameNode?.(card.uuid, next)
    if (r && typeof (r as Promise<ChannelResult>).then === 'function') {
      // 文件改名要移动磁盘文件：先收起输入框，等回执失败再吐司并还原草稿
      setEditing(false)
      setDraft(card.title)
      void (r as Promise<ChannelResult>).then((res) => {
        if ('error' in res) {
          onToast?.(res.error)
          setDraft(card.title)
        }
      })
      return
    }
    if (r && 'error' in r) {
      onToast?.(r.error)
      setDraft(card.title)
    }
  }

  return (
    <div className="topo-head flex shrink-0 items-center" style={{ height: OUTLINE_HEAD }} title={card.title}>
      <span className="topo-badge shrink-0">
        {tone === 'file' ? <FileTypeIcon name={fileIconName} size={11} /> : <KindIcon kind={tone} size={9} />}
        {tone === 'file' ? fileTypeLabelOf(card) : t(kindLabel(tone))}
      </span>
      {/* 网页卡的站点 logo：加载完成后写进节点数据的 favicon，跟分享走 */}
      {isWebNode && card.web?.icon ? (
        <img
          src={card.web.icon}
          alt=""
          className="h-3.5 w-3.5 shrink-0 select-none rounded-[3px] object-contain"
          draggable={false}
        />
      ) : null}
      {editing ? (
        <input
          ref={inputRef}
          data-title-input={card.uuid}
          className="topo-title-input min-w-0 flex-1"
          value={draft}
          autoFocus
          spellCheck={false}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setDraft(e.target.value)}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onBlur={() => {
            if (cancelEditRef.current) {
              cancelEditRef.current = false
              setDraft(card.title)
              setEditing(false)
              return
            }
            commitEdit()
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              e.currentTarget.blur()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              cancelEditRef.current = true
              e.currentTarget.blur()
            }
          }}
        />
      ) : (
        <>
          <span
            data-open-title={card.uuid}
            title={isWebNode && card.web?.url ? `${card.title}\n${card.web.url}` : card.title}
            className="topo-title min-w-0 shrink"
          >
            {card.title}
          </span>
          <button
            type="button"
            data-title-edit={card.uuid}
            className="topo-title-edit shrink-0"
            title={t('编辑标题')}
            aria-label={t('编辑标题')}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={beginEdit}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <Pencil size={10} strokeWidth={1.8} />
          </button>
          {/* 标题不再 flex-1：这段空白只负责把右侧统计推到边上，点它不会打开节点 */}
          <span aria-hidden="true" className="min-w-0 flex-1" />
        </>
      )}
      {showAnnotStats && (
        <span className="shrink-0" onPointerDown={(e) => e.stopPropagation()}>
          <AnnotStatsButton variant="card" annotations={annotations} onLocate={onLocate} onEdit={onEdit} />
        </span>
      )}
    </div>
  )
})

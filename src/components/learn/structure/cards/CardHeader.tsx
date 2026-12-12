/**
 * 卡片头部：类型徽章（含自绘小图标）+ 站点 logo + 标题（点它打开）+ 注解统计 / 笔记字数。
 *
 * 高度**必须**等于 OUTLINE_HEAD：目标项圆点的 y 是按这个常量算的
 * （slotAnchorY = OUTLINE_HEAD + 行号 × 行高），这里一旦改成 minHeight 或加 padding，
 * 圆点就会和它那一行错开——真错过一次。
 */

import type { Annotation } from '../../../../learn/types'
import type { NodeKind } from '../../../../learn/v4/types'
import { kindLabel } from '../../../../learn/v4/registry'
import { t } from '../../../../i18n'
import { AnnotStatsButton } from '../../AnnotStatsTip'
import { KindIcon } from '../CanvasChrome'
import { OUTLINE_HEAD, CARD_META_ROW, fileTypeLabelOf, type CardView } from '../structureView'
import { memo } from 'react'

function cardDate(ts?: number): string {
  if (!ts) return ''
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`
}

/** 标题下方的元信息：tags + 创建时间。大纲卡的槽位口径不吃这一行，单独不渲染。 */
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
}

export const CardHeader = memo(function CardHeader({
  card,
  tone,
  isWebNode,
  annotations,
  showAnnotStats,
  onOpenAnnotation,
}: CardHeaderProps) {
  const onLocate = (a: Annotation): void => onOpenAnnotation(card, a, 'locate')
  const onEdit = (a: Annotation): void => onOpenAnnotation(card, a, 'edit')
  return (
    <div className="topo-head flex shrink-0 items-center" style={{ height: OUTLINE_HEAD }} title={card.title}>
      <span className="topo-badge shrink-0">
        <KindIcon kind={tone} size={9} />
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
      <span
        data-open-title={card.uuid}
        title={isWebNode && card.web?.url ? `${card.title}\n${card.web.url}` : card.title}
        className="topo-title line-clamp-2 min-w-0 flex-1 break-words"
      >
        {card.title}
      </span>
      {showAnnotStats && (
        <span className="shrink-0" onPointerDown={(e) => e.stopPropagation()}>
          <AnnotStatsButton variant="card" annotations={annotations} onLocate={onLocate} onEdit={onEdit} />
        </span>
      )}
      {/*
        笔记卡的字数与标题**同一行**（行尾对齐，右键菜单里改名/生成总结的是它）：
        原先独占一行的「{N} 字」纯粹浪费一行卡面。
      */}
      {card.kind === 'note' && (
        <span className="ml-auto shrink-0 pl-1 text-[10.5px] text-ink-faint" title={card.subtitle}>
          {card.subtitle}
        </span>
      )}
    </div>
  )
})

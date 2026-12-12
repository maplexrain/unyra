/**
 * 归纳卡的卡面：一行一个**被内嵌节点**。
 *
 * 这不是独立节点卡：没有目标项占位、没有「加一行」、没有认领槽位。每行只是一条
 * 指向真实节点的引用，右侧菱形是**那个节点自己的下游接入点**——从这里拉线，
 * 数据上就是从被内嵌节点出发，归纳卡不记录、也不接管这条连接。
 */

import { KindIcon } from '../CanvasChrome'
import { FileTypeIcon } from '../../FileTypeIcon'
import type { CardView } from '../structureView'
import { SLOT_ROW, toneOf } from '../structureView'
import { extOf, fileNameOf } from '../../../../learn/tabs'
import { kindLabel } from '../../../../learn/v4/registry'
import { t } from '../../../../i18n'

/** 归纳行的创建时间：tip 里只到日，老数据的异常值直接留空 */
function createdAtText(value?: number | string): string {
  if (value === undefined || value === null || value === '') return ''
  const raw = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  const date = new Date(raw)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString()
}

export function GroupBody({
  card,
  onRemoveFromGroup,
}: {
  card: CardView
  onRemoveFromGroup?: (groupUuid: string, memberUuid: string) => void
}) {
  const members = card.members ?? []
  if (!members.length) {
    return (
      <div className="topo-group-empty">
        把普通节点拖进来
        <span>只做视觉归纳，不改父子关系与连线</span>
      </div>
    )
  }
  return (
    <div className="topo-group-list">
      {members.map((member) => {
        const fileName = member.fileUrl ? fileNameOf(member.fileUrl) : ''
        const iconName = member.kind === 'file' ? (fileName || member.title) : ''
        const ext = iconName ? extOf(iconName) : ''
        const titleHasExt = !!ext && member.title.toLowerCase().endsWith(ext.toLowerCase())
        const created = createdAtText(member.createdAt)
        const icon = (size: number) =>
          iconName ? (
            <FileTypeIcon name={iconName} size={size} title={member.title} />
          ) : (
            <KindIcon kind={member.kind} size={size} />
          )
        return (
        <div
          key={member.uuid}
          data-group-member={member.uuid}
          className={`topo-group-row ${toneOf(member.kind)}`}
          style={{ height: SLOT_ROW }}
        >
          <span className={`topo-group-kind ${toneOf(member.kind)}`}>{icon(13)}</span>
          <span className="topo-group-title" title={member.title}>
            {member.title}
            {ext && !titleHasExt && <span className="topo-group-ext">{ext}</span>}
          </span>
          {member.childCount > 0 && <span className="topo-group-count">{member.childCount}</span>}
          {onRemoveFromGroup && (
            <button
              type="button"
              className="topo-group-remove"
              title="从归纳卡移除（不删除节点，也不改它的连线）"
              aria-label={`从归纳卡移除 ${member.title}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                onRemoveFromGroup(card.uuid, member.uuid)
              }}
            >
              ×
            </button>
          )}
          <span
            data-group-member-dot={member.uuid}
            data-group-member-dot-parent={card.uuid}
            className={`topo-slot-dot topo-group-dot ${member.childCount > 0 ? 'is-filled' : ''}`}
            title="从这里拉线：接的是这个被归纳节点自己的下游"
          />
          {/* 悬停 tip：从行左缘弹出，三角指回这一行；只读展示，不接指针 */}
          <div className="topo-group-tip" role="tooltip">
            <div className="topo-group-tip-head">
              <span className={`topo-group-kind ${toneOf(member.kind)}`}>{icon(12)}</span>
              <span className="topo-group-tip-title">{member.title}</span>
            </div>
            <div className="topo-group-tip-meta">
              <span>{kindLabel(member.kind)}</span>
              <span>· {member.childCount > 0 ? t('{0} 个下级', String(member.childCount)) : t('没有下级')}</span>
              {created && <span>· {created}</span>}
            </div>
            {member.subtitle && <div className="topo-group-tip-sub">{member.subtitle}</div>}
            {member.tags?.length ? (
              <div className="topo-group-tip-tags">
                {member.tags.map((tag) => (
                  <span key={tag} className="topo-group-tip-tag">
                    {tag}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </div>
        )
      })}
    </div>
  )
}

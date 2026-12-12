/**
 * 归纳卡的卡面：一行一个**被内嵌节点**。
 *
 * 这不是大纲卡：没有目标项占位、没有「加一行」、没有认领槽位。每行只是一条
 * 指向真实节点的引用，右侧圆点是**那个节点自己的下游接入点**——从这里拉线，
 * 数据上就是从被内嵌节点出发，归纳卡不记录、也不接管这条连接。
 */

import { KindIcon } from '../CanvasChrome'
import { FileTypeIcon } from '../../FileTypeIcon'
import type { CardView } from '../structureView'
import { SLOT_ROW, toneOf } from '../structureView'
import { extOf, fileNameOf } from '../../../../learn/tabs'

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
        把非大纲节点拖进来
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
        return (
        <div
          key={member.uuid}
          data-group-member={member.uuid}
          className={`topo-group-row ${toneOf(member.kind)}`}
          style={{ height: SLOT_ROW }}
        >
          <span className={`topo-group-kind ${toneOf(member.kind)}`}>
            {iconName ? (
              <FileTypeIcon name={iconName} size={13} title={member.title} />
            ) : (
              <KindIcon kind={member.kind} size={13} />
            )}
          </span>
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
            // 让 useDotYMeasurement 也能量到它；指针处理里 group-dot 优先于普通 slot-dot。
            data-slot-dot={member.uuid}
            data-slot-dot-parent={card.uuid}
            className="topo-slot-dot topo-group-dot"
            title="从这里拉线：接的是这个被归纳节点自己的下游"
          />
        </div>
        )
      })}
    </div>
  )
}

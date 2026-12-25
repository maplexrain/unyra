/**
 * Body of a summary card: one **embedded node** per row.
 *
 * This is not a standalone node card: no target-item placeholder, no 'add row', no claim
 * slot. Each row is only a reference to a real node; the diamond on the right is **that node's
 * own downstream attachment point** — a line pulled from here originates at the embedded
 * node; the summary card neither records nor takes over this connection.
 */

import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { GripVertical } from 'lucide-react'
import { KindIcon } from '../CanvasChrome'
import { FileTypeIcon } from '../../FileTypeIcon'
import { SiteFavicon } from '../../SiteFavicon'
import type { CardView } from '../structureView'
import { SLOT_ROW, toneOf } from '../structureView'
import { extOf, fileNameOf } from '../../../../learn/tabs'
import { kindLabel } from '../../../../learn/v4/registry'
import { CARD_W } from '../../../../learn/v4/canvasMetrics'
import { t } from '../../../../i18n'

/** Creation time of the summary row: the tip shows only the date; invalid values in legacy data are left blank */
function createdAtText(value?: number | string): string {
  if (value === undefined || value === null || value === '') return ''
  const raw = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  const date = new Date(raw)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString()
}

export function GroupBody({
  card,
  onRemoveFromGroup,
  onReorderMember,
}: {
  card: CardView
  onRemoveFromGroup?: (groupUuid: string, memberUuid: string) => void
  onReorderMember?: (groupUuid: string, memberUuid: string, toIndex: number) => void
}) {
  const members = card.members ?? []
  const listRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<{ from: number; pointerId: number } | null>(null)
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const [dropAt, setDropAt] = useState<number | null>(null)

  const endDrag = (commit: boolean) => {
    const drag = dragRef.current
    dragRef.current = null
    if (commit && drag && dropAt != null && dropAt !== drag.from && onReorderMember) {
      const member = members[drag.from]
      if (member) onReorderMember(card.uuid, member.uuid, dropAt)
    }
    setDragFrom(null)
    setDropAt(null)
  }

  const onGripDown = (e: ReactPointerEvent<HTMLButtonElement>, index: number) => {
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = { from: index, pointerId: e.pointerId }
    setDragFrom(index)
    setDropAt(index)
  }

  const onGripMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!dragRef.current) return
    e.stopPropagation()
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-group-member]') ?? [])]
    let next = rows.length - 1
    for (let i = 0; i < rows.length; i += 1) {
      const rect = rows[i].getBoundingClientRect()
      if (e.clientY < rect.top + rect.height / 2) {
        next = i
        break
      }
    }
    setDropAt(Math.max(0, Math.min(members.length - 1, next)))
  }

  if (!members.length) {
    return (
      <div className="topo-group-empty">
        {t('Drag regular nodes in')}
        <span>{t('Visual grouping only; parent-child links and edges stay untouched')}</span>
      </div>
    )
  }
  return (
    <div className="topo-group-list" ref={listRef}>
      {members.map((member, index) => {
        const fileName = member.fileUrl ? fileNameOf(member.fileUrl) : ''
        const iconName = member.kind === 'file' ? (fileName || member.title) : ''
        const web = member.kind === 'web' && member.web?.url ? member.web : null
        const ext = iconName ? extOf(iconName) : ''
        const titleHasExt = !!ext && member.title.toLowerCase().endsWith(ext.toLowerCase())
        const created = createdAtText(member.createdAt)
        const icon = (size: number) =>
          web ? (
            <SiteFavicon
              url={web.url}
              seed={web.icon}
              size={size}
              imgClassName={size >= 13 ? 'h-3.5 w-3.5' : 'h-3 w-3'}
              fallback={<KindIcon kind="web" size={size} />}
            />
          ) : iconName ? (
            <FileTypeIcon name={iconName} size={size} title={member.title} />
          ) : (
            <KindIcon kind={member.kind} size={size} />
          )
        return (
        <div
          key={member.uuid}
          data-group-member={member.uuid}
          className={`topo-group-row ${toneOf(member.kind)}${dragFrom === index ? ' is-dragging' : ''}${
            dropAt === index && dragFrom != null && dragFrom !== index ? ' is-drop-at' : ''
          }`}
          style={{ height: SLOT_ROW }}
        >
          {onReorderMember && (
            <button
              type="button"
              className="topo-group-grip"
              title={t('Drag to reorder grouping')}
              aria-label={t('Drag to reorder {0}', member.title)}
              onPointerDown={(e) => onGripDown(e, index)}
              onPointerMove={onGripMove}
              onPointerUp={() => endDrag(true)}
              onPointerCancel={() => endDrag(false)}
              onClick={(e) => e.stopPropagation()}
            >
              <GripVertical size={11} />
            </button>
          )}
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
              title={t('Remove from summary card (does not delete the node or change its connections)')}
              aria-label={t('Remove {0} from summary card', member.title)}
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
            title={t('Drag a link from here: connects to this embedded node\'s own downstream')}
          />
          {/* Hover tip: pops from the row's left edge, triangle pointing back to the row; read-only display, no pointer capture */}
          <div
            className="topo-group-tip"
            role="tooltip"
            // Default width = 4/5 of the document node card width (CARD_W * 0.8); long titles and tags still wrap at this width.
            style={{ width: Math.round(CARD_W * 0.8) }}
          >
            <div className="topo-group-tip-head">
              <span className={`topo-group-kind ${toneOf(member.kind)}`}>{icon(12)}</span>
              <span className="topo-group-tip-title">{member.title}</span>
            </div>
            <div className="topo-group-tip-meta">
              <span>{t(kindLabel(member.kind))}</span>
              <span>· {member.childCount > 0 ? t('{0} children', String(member.childCount)) : t('No children')}</span>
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

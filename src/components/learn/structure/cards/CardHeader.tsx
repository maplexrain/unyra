/**
 * Card header: type badge (with hand-drawn small icon) + site logo + title (click to open) +
 * annotation stats / note word count.
 *
 * The height **must** equal OUTLINE_HEAD: the outline target dot's y is computed from this
 * constant (slotAnchorY = OUTLINE_HEAD + lineNumber × lineHeight). Changing this to minHeight
 * or adding padding would shift the dot off its row — this has already happened once.
 */

import type { Annotation } from '../../../../learn/types'
import type { NodeKind } from '../../../../learn/v4/types'
import type { ChannelReply, ChannelResult } from '../canvasTypes'
import { kindLabel } from '../../../../learn/v4/registry'
import { t } from '../../../../i18n'
import { AnnotStatsButton } from '../../AnnotStatsTip'
import { FileTypeIcon } from '../../FileTypeIcon'
import { SiteFavicon } from '../../SiteFavicon'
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

/** Meta info under the title: tags + creation time. */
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
  /** Badge and tone follow this kind (a file card bound to a URL renders as a web node) */
  tone: NodeKind
  /** Web node: site logo before the title, address attached to the title */
  isWebNode: boolean
  annotations: Annotation[]
  showAnnotStats: boolean
  /** Click an annotation stat entry: queue locate/edit requests first, then open the page for the source to consume */
  onOpenAnnotation: (card: CardView, annotation: Annotation, action: 'locate' | 'edit') => void
  /** Pencil after the title: generic rename (file nodes rename the real file too, so it may be async) */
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
  /** Web node (or a legacy file card bound to a URL): fetch/cache the target site's favicon */
  const webUrl = isWebNode
    ? (card.web?.url ?? '')
    : tone === 'web' && card.kind === 'file'
      ? (card.file?.url ?? '')
      : ''
  const webIcon = isWebNode ? card.web?.icon : undefined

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
      // Renaming a file moves the on-disk file: close the input first; on a failed receipt, toast and restore the draft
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
      {/* Site logo of the web card: cached/fetched target site favicon, seeded by the icon written into node data; the web badge stays the default glyph */}
      {webUrl ? (
        <SiteFavicon url={webUrl} seed={webIcon} fallback={null} imgClassName="h-3.5 w-3.5" />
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
            title={t('Edit title')}
            aria-label={t('Edit title')}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={beginEdit}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <Pencil size={10} strokeWidth={1.8} />
          </button>
          {/* Title no longer flex-1: this empty space only pushes the right-side stats to the edge; clicking it does not open the node */}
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

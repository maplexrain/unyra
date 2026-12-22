/**
 * Leading type icon for one delivery ledger row.
 *
 * Uses the same identity vocabulary as tabs and the resource explorer so the same content looks
 * the same in both places: node kinds render DocTypeIcon (teaching doc / superdoc / exam /
 * classroom / video / web), ordinary files render FileTypeIcon (extension glyphs plus our custom
 * SVG glyphs for Office, ebooks, exam, classroom and superdoc files).
 *
 * A delivery row shows what the content browser will open, so the real path goes through
 * tabRefForPath first — the same single source of truth the opener uses — and only falls back to
 * path detection while the learn store is not loaded.
 */
import { memo, useMemo } from 'react'
import { Presentation } from 'lucide-react'
import type { TabRef } from '../../../learn/types'
import type { NodeRecord } from '../../../learn/v4/types'
import { tabRefForPath } from '../../../learn/nodeTab'
import { extOf } from '../../../learn/tabs'
import { liveLearnStore } from '../../../learn/store/live'
import { DocTypeIcon, type DocKindKey } from '../../learn/docTypes'
import { FileTypeIcon } from '../../learn/FileTypeIcon'
import { fileIconKind } from '../../learn/fileIconData'
import { SiteFavicon } from '../../learn/SiteFavicon'

type DeliveryIconModel =
  | { key: 'classroom'; kind: 'classroom' }
  | { key: 'web'; kind: 'web'; url: string; seed?: string }
  | { key: string; kind: 'doc'; docKind: DocKindKey }
  | { key: string; kind: 'file'; name: string }

const NODE_DOC_KIND: Partial<Record<TabRef['kind'], DocKindKey>> = {
  teach: 'teach',
  note: 'note',
  super: 'super',
  exam: 'exam',
  outline: 'outline',
  web: 'web',
  video: 'video',
}

/** Node-record paths without a matching node stay in the teaching-doc family, not generic files */
function isNodeRecordPath(path: string): boolean {
  const norm = path.trim().replace(/\\/g, '/')
  return /^@docs\/./i.test(norm) || /(?:^|\/)nodes\/[^/?#]+\.json$/i.test(norm)
}

/** Same precedence as the tab bar: an explicit title carrying an extension names the file best */
function fileIconName(path: string, title?: string): string {
  return title && extOf(title) ? title : path
}

function resolveIcon(path: string, title?: string, goalId?: string): DeliveryIconModel {
  const raw = path.trim()
  const store = liveLearnStore()
  const ref = store ? tabRefForPath(store, raw, title, goalId) : null
  if (ref) {
    if (ref.kind === 'web' && ref.url) {
      const node = store && ref.fileNodeId ? store.nodes[ref.fileNodeId] : undefined
      const icon = node?.kind === 'web' ? (node as NodeRecord<'web'>).data.icon : undefined
      return { key: 'web', kind: 'web', url: ref.url, ...(icon ? { seed: icon } : {}) }
    }
    if (ref.kind === 'classroom') return { key: 'classroom', kind: 'classroom' }
    const docKind = NODE_DOC_KIND[ref.kind]
    if (docKind) return { key: docKind, kind: 'doc', docKind }
    if (ref.kind === 'local') {
      if (isNodeRecordPath(raw)) return { key: 'teach', kind: 'doc', docKind: 'teach' }
      const name = fileIconName(ref.path, ref.title)
      return { key: fileIconKind(name), kind: 'file', name }
    }
  }
  if (isNodeRecordPath(raw)) return { key: 'teach', kind: 'doc', docKind: 'teach' }
  const name = fileIconName(raw, title)
  return { key: fileIconKind(name), kind: 'file', name }
}

export const DeliveryTypeIcon = memo(function DeliveryTypeIcon({
  path,
  title,
  goalId,
}: {
  path: string
  title?: string
  goalId?: string
}) {
  const model = useMemo(() => resolveIcon(path, title, goalId), [path, title, goalId])
  return (
    <span
      aria-hidden="true"
      data-delivery-icon={model.key}
      className="flex h-4 w-4 shrink-0 items-center justify-center"
    >
      {model.kind === 'web' ? (
        <SiteFavicon url={model.url} seed={model.seed} size={13} />
      ) : model.kind === 'classroom' ? (
        <span className="flex h-4 w-4 shrink-0 items-center justify-center text-sky-400">
          <Presentation size={13} />
        </span>
      ) : model.kind === 'doc' ? (
        <DocTypeIcon kind={model.docKind} size={13} />
      ) : (
        <FileTypeIcon name={model.name} size={14} />
      )}
    </span>
  )
})
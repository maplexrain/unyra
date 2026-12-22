/**
 * Deliverables at the bottom of a message: what files this round changed (this round's
 * deliverables) and which sources were referenced (references).
 *
 * Why two blocks, not one 'this round · N files · N references': sources are not
 * deliverables. Counting web citations as 'deliverables' would make the bar appear in
 * pure Q&A and muddle semantics — so files and sources are shown in separate sections
 * divided by a thin line; with sources only, the whole block shows just 'References'.
 *
 * Why its own block rather than having the model restate them in the body: body wording
 * varies every time, the UI cannot display it uniformly, and it cannot persist with the
 * session. Data is registered via api.delivery.submit (see agent/delivery).
 *
 * Clickability is judged before drawing: each deliverable goes through deliveryTargetOf
 * (resolve real path / path alias into one on-disk path) before render, then a files.stat check.
 * The row itself carries no viewer type — opening goes through the content browser, which maps
 * the path to its node viewer (superdoc / classroom / exam / local). Rows that cannot be resolved
 * or whose on-disk file is gone **degrade to plain text** — no longer drawn as a dead button; the
 * reason is written in the title, visible on hover.
 *
 * Visually deliberately light: it is a closing ledger, not part of the body — one record
 * takes one row, overlong entries are ellipsized (full content in title); with neither
 * deliverables nor sources the whole block does not render.
 */
import { memo, useEffect, useId, useMemo, useRef, useState } from 'react'
import { FilePenLine, FilePlus2, FileX2, Link2, PackageCheck } from 'lucide-react'
import { hasDelivery, type DeliveryAction, type DeliveryFile, type DeliveryRecord } from '../../../agent/delivery'
import { openChipRef } from '../../../lib/docChip'
import type { ChipPayload } from '../../../lib/chipSyntax'
import { openWebLink } from '../../../lib/externalLink'
import { t, useLocale } from '../../../i18n'
import { renderInline } from '../../../lib/markdown'
import { DocTypeIcon } from '../../learn/docTypes'
import { DeliveryPreview } from './DeliveryPreview'
import { DeliveryTypeIcon } from './DeliveryTypeIcon'
import {
  DELIVERY_PREVIEW_TRANSITION_MS,
  useActiveDeliveryPreviewId,
  useDeliveryPreviewScope,
} from './deliveryPreviewScope'
import { deliveryTargetsOf, type DeliveryTarget } from './deliveryChip'

/** Small trailing icon: tell added / modified / deleted apart at a glance (type identity leads the row) */
function ActionIcon({ action }: { action: DeliveryAction }) {
  if (action === 'created') return <FilePlus2 size={11} className="shrink-0 text-ok-deep" />
  if (action === 'deleted') return <FileX2 size={11} className="shrink-0 text-danger" />
  return <FilePenLine size={11} className="shrink-0 text-ink-faint" />
}

const actionLabel = (action: DeliveryAction): string =>
  action === 'created' ? t('新增') : action === 'deleted' ? t('删除') : t('修改')

/**
 * The landing point shown on a deliverable row is its human-readable title (the node title
 * resolved by the content store, or a display title supplied in the ledger); only fall back
 * to the real path — never surface a bare @docs uuid as the row label when a title exists.
 */
function labelOf(file: DeliveryFile, target: DeliveryTarget): string {
  const title = (file.title ?? '').trim() || target.title?.trim()
  return title || file.path
}

function rowTooltipOf(file: DeliveryFile, label: string, absPath: string | null): string {
  if (label !== file.path) return `${label} · ${file.path}`
  return absPath ?? file.path
}

/** The source row carries a domain on the right end; easier to recognize than the whole URL and does not squeeze the title out */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/**
 * Disk re-check of the resolved landing path: degradation only watches 'definitely absent'.
 * Missing bridge or main-process refusal (ok:false) both count as 'not probed', staying
 * clickable — better let the opener report an error than miss a file that still exists.
 */
function useResolvedTarget(targets: DeliveryTarget[]): { target: DeliveryTarget; missing: boolean } {
  const key = targets.map((t) => t.absPath ?? `#${t.payload?.type ?? ''}`).join('|')
  const [verdict, setVerdict] = useState<{ key: string; index: number; missing: boolean } | null>(null)

  useEffect(() => {
    if (!targets.some((t) => t.absPath)) return
    if (typeof window === 'undefined') return
    const files = window.mojiNative?.files ?? window.mojiNative?.base?.files
    if (!files?.stat) return
    let alive = true
    const settle = (index: number, missing: boolean) => {
      if (alive) setVerdict({ key, index, missing })
    }
    void (async () => {
      for (let i = 0; i < targets.length; i++) {
        const abs = targets[i].absPath
        if (!abs) {
          settle(i, false)
          return
        }
        try {
          const res = await files.stat(abs)
          if (!alive) return
          if (!res.ok) {
            settle(i, false)
            return
          }
          if ((res.stat?.exists ?? res.exists) !== false) {
            settle(i, false)
            return
          }
        } catch {
          settle(i, false)
          return
        }
      }
      settle(0, true)
    })()
    return () => {
      alive = false
    }
  }, [key, targets])

  const hit = verdict?.key === key ? verdict : null
  return { target: targets[hit?.index ?? 0], missing: !!hit?.missing }
}

/** Web sources also verify protocol first: non-http(s) degrade to plain text in the renderer as well */
function webProblemOf(url: string): string | null {
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:' ? null : '只支持 http(s) 链接'
  } catch {
    return '链接格式不合法'
  }
}

/** Open in the top-bar tab strip (the regular content-browser opener); external links remain the last fallback. */
function openDelivered(payload: ChipPayload, onOpenFile?: (pathOrRel: string, title?: string) => void) {
  const opened = openChipRef(payload)
  if (opened !== null && opened !== undefined) return
  if (payload.type === 'web') {
    if (payload.url) openWebLink(payload.url)
    return
  }
  if (payload.type === 'local') onOpenFile?.(payload.path ?? '', payload.title)
}

/** Shared inline rendering for note: clickable and degraded rows share it, avoiding style divergence */
function NoteText({ note, label }: { note?: string; label: string }) {
  if (!note || note === label) return null
  return (
    <span
      className="max-w-[45%] min-w-0 shrink-0 truncate text-ink-faint [&_strong]:font-semibold [&_strong]:text-ink-soft"
      title={note}
      dangerouslySetInnerHTML={{ __html: renderInline(note) }}
    />
  )
}

/**
 * One file delivery: resolve whether it opens first, then render a button or plain text.
 *
 * The resolution lives here (not recomputed on every parent traversal) so each row does it
 * once: locating needs the data tree and on-disk recheck sends an IPC, neither should repeat
 * on every parent re-render.
 */
function DeliveryFileRow({
  file,
  goalId,
  previewing,
  onPreview,
}: {
  file: DeliveryFile
  goalId?: string
  previewing: boolean
  onPreview: (payload: ChipPayload, title: string) => void
}) {
  const targets = useMemo(() => deliveryTargetsOf(file, goalId), [file, goalId])
  const { target, missing } = useResolvedTarget(targets)

  const label = labelOf(file, target)
  const blocked = target.problem ?? (missing ? '磁盘上已找不到这个文件' : null)

  if (blocked || !target.payload) {
    return (
      <li className="flex min-w-0 items-center" data-delivery-unopenable="1">
        <span
          className="flex min-w-0 flex-1 items-center gap-1.5 text-[11.5px] leading-5 text-ink-faint"
          title={`${rowTooltipOf(file, label, target.absPath)} · ${blocked ?? t('打不开')}`}
          aria-label={`${actionLabel(file.action)}：${label}（打不开）`}
        >
          <DeliveryTypeIcon path={file.path} title={file.title} goalId={file.goalId ?? goalId} />
          <span className="min-w-0 flex-1 truncate">{label}</span>
          <NoteText note={file.note} label={label} />
          <ActionIcon action={file.action} />
        </span>
      </li>
    )
  }

  return (
    <li className="flex min-w-0 items-center">
      <button
        type="button"
        onClick={() => {
          const payload = target.payload
          if (!payload) return
          // Expand the preview inside this message bubble instead of jumping to a tab
          onPreview(payload, label)
        }}
        title={rowTooltipOf(file, label, target.absPath)}
        aria-label={`${actionLabel(file.action)}：${label}`}
        aria-expanded={previewing}
        data-delivery-row="1"
        data-delivery-active={previewing ? '1' : undefined}
        className={
          'flex min-w-0 flex-1 items-center gap-1.5 text-left text-[11.5px] leading-5 transition ' +
          (previewing ? 'text-seal' : 'text-ink-soft hover:text-ink')
        }
      >
        <DeliveryTypeIcon path={file.path} title={file.title} goalId={file.goalId ?? goalId} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <NoteText note={file.note} label={label} />
        <ActionIcon action={file.action} />
      </button>
    </li>
  )
}

export const DeliveryBlock = memo(function DeliveryBlock({
  delivery,
  onOpenFile,
  goalId,
}: {
  delivery: DeliveryRecord
  onOpenFile?: (pathOrRel: string, title?: string) => void
  goalId?: string
}) {
  // memo blocks the parent's re-render, so locale switching must be subscribed here
  useLocale()
    const scope = useDeliveryPreviewScope()
  const blockId = useId()
  const activePreviewId = useActiveDeliveryPreviewId(scope)
  const active = activePreviewId === blockId
  const [preview, setPreview] = useState<{
    key: string
    kind: 'file' | 'source'
    payload: ChipPayload
    title: string
  } | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const closeTimerRef = useRef<number | null>(null)
  const openFrameRef = useRef<number | null>(null)

  // Only one expanded preview per message list: when another block owns the scope, collapse this one.
  useEffect(() => {
    if (openFrameRef.current != null) {
      window.cancelAnimationFrame(openFrameRef.current)
      openFrameRef.current = null
    }
    if (closeTimerRef.current != null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
    if (!preview) return
    if (active) {
      // Let the browser paint the collapsed grid first, then transition width/height open.
      openFrameRef.current = window.requestAnimationFrame(() => {
        openFrameRef.current = null
        setPreviewOpen(true)
      })
      return () => {
        if (openFrameRef.current != null) {
          window.cancelAnimationFrame(openFrameRef.current)
          openFrameRef.current = null
        }
      }
    }
    setPreviewOpen(false)
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null
      setPreview(null)
    }, DELIVERY_PREVIEW_TRANSITION_MS)
    return () => {
      if (closeTimerRef.current != null) {
        window.clearTimeout(closeTimerRef.current)
        closeTimerRef.current = null
      }
    }
  }, [active, preview])

  // Drop a preview if the delivery record no longer contains that row.
  useEffect(() => {
    if (!preview) return
    const present =
      preview.kind === 'source'
        ? delivery.sources.some((s) => 'source:' + s.url === preview.key)
        : delivery.files.some((f) => f.path === preview.key)
    if (!present) {
      setPreview(null)
      setPreviewOpen(false)
      if (scope.get() === blockId) scope.set(null)
    }
  }, [delivery.files, delivery.sources, preview, scope, blockId])

  // Release the shared slot and timers if the message unmounts mid-preview.
  useEffect(
    () => () => {
      if (openFrameRef.current != null) window.cancelAnimationFrame(openFrameRef.current)
      if (closeTimerRef.current != null) window.clearTimeout(closeTimerRef.current)
      if (scope.get() === blockId) scope.set(null)
    },
    [scope, blockId],
  )

  // Clicking anywhere outside the bubble that owns the open preview collapses it.
  useEffect(() => {
    if (!active || !preview) return
    const onOutside = (event: Event) => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (target.closest('[data-delivery-preview], [data-floating-overlay]')) return
      const ownRoot = rootRef.current
      const ownBubble = ownRoot?.closest('[data-role-bubble]')
      const hitBubble = target.closest('[data-role-bubble]')
      if (ownBubble ? hitBubble === ownBubble : ownRoot?.contains(target)) return
      scope.set(null)
    }
    document.addEventListener('pointerdown', onOutside, true)
    document.addEventListener('click', onOutside, true)
    return () => {
      document.removeEventListener('pointerdown', onOutside, true)
      document.removeEventListener('click', onOutside, true)
    }
  }, [active, preview, scope])

  if (!hasDelivery(delivery)) return null

  const hasFiles = delivery.files.length > 0
  const hasSources = delivery.sources.length > 0

  const openPreview = (selection: {
    key: string
    kind: 'file' | 'source'
    payload: ChipPayload
    title: string
  }) => {
    if (active && preview?.key === selection.key) {
      scope.set(null)
      return
    }
    if (closeTimerRef.current != null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
    setPreview(selection)
    if (scope.get() !== blockId) scope.set(blockId)
  }

  return (
    <div
      ref={rootRef}
      data-delivery-block
      className="mt-2 border-t border-line/60 pt-2"
    >
      {hasFiles && (
        <section>
          <div className="flex items-center gap-1.5 text-[12px] font-medium leading-5 text-ink-soft">
            <PackageCheck size={12} className="shrink-0 text-seal" />
            <span>{t('本轮交付')}</span>
            <span className="text-[11px] font-normal tabular-nums text-ink-faint">
              · {t('{0} 个文件', String(delivery.files.length))}
            </span>
          </div>
          <ul>
            {delivery.files.map((f) => (
              <DeliveryFileRow
                key={'f:' + f.path}
                file={f}
                goalId={goalId}
                previewing={active && preview?.kind === 'file' && preview.key === f.path}
                onPreview={(payload, title) => openPreview({ key: f.path, kind: 'file', payload, title })}
              />
            ))}
          </ul>
        </section>
      )}

      {hasFiles && hasSources && <div className="my-1.5 border-t border-line/60" />}

      {hasSources && (
        <section>
          <div className="flex items-center gap-1.5 text-[12px] font-medium leading-5 text-ink-soft">
            <Link2 size={12} className="shrink-0 text-ink-faint" />
            <span>{t('参考来源')}</span>
          </div>
          <ul>
            {delivery.sources.map((s) => {
              const problem = webProblemOf(s.url)
              const sourceKey = 'source:' + s.url
              const sourcePreviewing = active && preview?.kind === 'source' && preview.key === sourceKey
              const body = (
                <>
                  <span
                    aria-hidden="true"
                    data-delivery-icon="web"
                    className="flex h-4 w-4 shrink-0 items-center justify-center"
                  >
                    <DocTypeIcon kind="web" size={12} />
                  </span>
                  <span className="min-w-0 flex-1 truncate underline underline-offset-2">{s.title}</span>
                  <span className="shrink-0 text-[10px] text-ink-faint">{hostOf(s.url)}</span>
                </>
              )
              if (problem) {
                return (
                  <li key={'s:' + s.url} className="flex min-w-0 items-center" data-delivery-unopenable="1">
                    <span
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-[11.5px] leading-5 text-ink-faint"
                      title={`${s.url} · ${problem}`}
                    >
                      {body}
                    </span>
                  </li>
                )
              }
              return (
                <li key={'s:' + s.url} className="flex min-w-0 items-center">
                  <button
                    type="button"
                    onClick={() =>
                      openPreview({
                        key: sourceKey,
                        kind: 'source',
                        payload: { type: 'web', url: s.url, title: s.title },
                        title: s.title,
                      })
                    }
                    title={s.url}
                    aria-expanded={sourcePreviewing}
                    data-delivery-source="1"
                    data-delivery-source-active={sourcePreviewing ? '1' : undefined}
                    className={
                      'flex min-w-0 flex-1 items-center gap-1.5 text-left text-[11.5px] leading-5 transition ' +
                      (sourcePreviewing ? 'text-seal' : 'text-ink-soft hover:text-ink')
                    }
                  >
                    {body}
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {preview && (
        <div
          className="delivery-preview-reveal"
          data-delivery-preview-reveal="1"
          data-open={previewOpen ? '1' : '0'}
        >
          <div className="delivery-preview-reveal-inner">
            <DeliveryPreview
              key={preview.key}
              payload={preview.payload}
              title={preview.title}
              onOpenInTab={() => openDelivered(preview.payload, onOpenFile)}
            />
          </div>
        </div>
      )}
    </div>
  )
})

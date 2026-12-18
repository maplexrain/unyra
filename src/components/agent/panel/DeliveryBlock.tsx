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
 * (same locating rules as chip.build) before render, then a files.stat check for local /
 * ws. Rows that cannot be located, whose target was deleted, or whose on-disk file is
 * gone **degrade to plain text** — no longer drawn as a dead button; the reason is written
 * in the title, visible on hover.
 *
 * Visually deliberately light: it is a closing ledger, not part of the body — one record
 * takes one row, overlong entries are ellipsized (full content in title); with neither
 * deliverables nor sources the whole block does not render.
 */
import { memo, useEffect, useMemo, useState } from 'react'
import { FilePenLine, FilePlus2, FileX2, Link2, PackageCheck } from 'lucide-react'
import { hasDelivery, type DeliveryAction, type DeliveryFile, type DeliveryRecord } from '../../../agent/delivery'
import { openChipRef } from '../../../lib/docChip'
import type { ChipPayload } from '../../../lib/chipSyntax'
import { openWebLink } from '../../../lib/externalLink'
import { t, useLocale } from '../../../i18n'
import { renderInline } from '../../../lib/markdown'
import { useChatSideOpeners } from './chatSideContext'
import { deliveryTargetsOf, type DeliveryTarget } from './deliveryChip'

/** Small leading icon: tell added / modified / deleted apart at a glance */
function ActionIcon({ action }: { action: DeliveryAction }) {
  if (action === 'created') return <FilePlus2 size={11} className="shrink-0 text-ok-deep" />
  if (action === 'deleted') return <FileX2 size={11} className="shrink-0 text-danger" />
  return <FilePenLine size={11} className="shrink-0 text-ink-faint" />
}

const actionLabel = (action: DeliveryAction): string =>
  action === 'created' ? t('新增') : action === 'deleted' ? t('删除') : t('修改')

/** Super-doc id is a uuid; node id is also a uuid, the panel only checks 'is this a uuid' */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The landing point shown on a deliverable row: super-doc shows the reverse-looked-up
 * title (payload.name), others the path itself; uuid-shaped with a note uses note (the
 * model usually writes the title in note), then the raw path as last resort.
 */
function labelOf(file: DeliveryFile, payload: ChipPayload | null): string {
  if (payload?.type === 'super' && payload.name) return payload.name
  const base = file.path.replace(/\\/g, '/').trim().split('/').pop() ?? file.path
  return UUID_RE.test(base) && file.note ? file.note : file.path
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
 * Disk re-check of candidate landing points: try in order; the **first one that really
 * exists** is what opens.
 *
 * Workspace paths in the delivery ledger have no unique interpretation (see deliveryChip's
 * workspaceRels), so one stat is not enough: checking only the contract-relative one would
 * leave files that really exist on disk and were written by files.* permanently
 * unopenable — that is what the user reported on 2026-12-04 (four browser artifacts all
 * under `users/{uid}/workspace/`).
 *
 * Degradation only watches 'definitely absent': bridge missing, main process refusing
 * stat (ok:false) both count as 'not probed', staying on the current candidate and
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

/** Old open path when there is no side panel: files still go to the local opener, others to the in-page opener. */
function openDelivered(payload: ChipPayload, onOpenFile?: (pathOrRel: string, title?: string) => void) {
  if (payload.type === 'local') {
    onOpenFile?.(payload.path ?? '', payload.title)
    return
  }
  openChipRef(payload)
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
  onOpenFile,
}: {
  file: DeliveryFile
  goalId?: string
  onOpenFile?: (pathOrRel: string, title?: string) => void
}) {
  const side = useChatSideOpeners()
  const targets = useMemo(() => deliveryTargetsOf(file, goalId), [file, goalId])
  const { target, missing } = useResolvedTarget(targets)

  const label = labelOf(file, target.payload)
  const blocked = target.problem ?? (missing ? '磁盘上已找不到这个文件' : null)

  if (blocked || !target.payload) {
    return (
      <li className="flex min-w-0 items-center" data-delivery-unopenable="1">
        <span
          className="flex min-w-0 flex-1 items-center gap-1.5 text-[11.5px] leading-5 text-ink-faint"
          title={`${file.path} · ${blocked ?? t('打不开')}`}
          aria-label={`${actionLabel(file.action)}：${label}（打不开）`}
        >
          <ActionIcon action={file.action} />
          <span className="min-w-0 flex-1 truncate">{label}</span>
          <NoteText note={file.note} label={label} />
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
          // Same rule as the web sources below: side pane first, and if that click lands
          // nowhere keep the plain open path as the fallback
          if (side?.openDelivery(payload)) return
          openDelivered(payload, onOpenFile)
        }}
        title={target.absPath ?? file.path}
        aria-label={`${actionLabel(file.action)}：${label}`}
        className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[11.5px] leading-5 text-ink-soft transition hover:text-ink"
      >
        <ActionIcon action={file.action} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <NoteText note={file.note} label={label} />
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
  const side = useChatSideOpeners()
  if (!hasDelivery(delivery)) return null

  const hasFiles = delivery.files.length > 0
  const hasSources = delivery.sources.length > 0

  return (
    <div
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
              <DeliveryFileRow key={'f:' + f.path} file={f} goalId={goalId} onOpenFile={onOpenFile} />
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
              const body = (
                <>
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
                    onClick={() => {
                      // Side pane first; if that click lands nowhere (opener not wired yet, the
                      // reference no longer resolves), still open the link instead of doing nothing
                      if (side?.openDelivery({ type: 'web', url: s.url, title: s.title })) return
                      openWebLink(s.url)
                    }}
                    title={s.url}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[11.5px] leading-5 text-ink-soft transition hover:text-ink"
                  >
                    {body}
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </div>
  )
})

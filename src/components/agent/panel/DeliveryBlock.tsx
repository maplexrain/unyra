/**
 * 消息底部的交付组件：这一轮改了什么文件（本轮交付）、引用了哪些来源（参考来源）。
 *
 * 为什么是两块、而不是一块「本轮交付 · N 个文件 · N 条参考」：来源不是交付物。
 * 把网页引证算进「交付」会让这一栏在纯问答里也出现，且语义混乱——所以文件与来源
 * 分区展示，中间用一条细线隔开；只有来源时整块只显示「参考来源」。
 *
 * 为什么单独做成一块、而不是让模型在正文里复述：正文写法每次都不同，界面没法统一
 * 展示，也没法随会话留下来。数据由 api.delivery.submit 登记（见 agent/delivery）。
 *
 * **可点性先判后画**：每条交付在渲染前先过 deliveryTargetOf（与 chip.build 同一份定位
 * 规则），再对 local / ws 补一次 files.stat。定位不到、目标已删、磁盘文件不在了的行
 * **降级成裸文本**——不再画成按钮却点不动；原因写在 title 里，鼠标悬停可见。
 *
 * 视觉上刻意压得很轻：它是收尾的账本，不是正文的一部分——一条记录只占一行，超长一律
 * 省略（完整内容在 title 里）；没有交付也没有来源就整块不渲染。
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

/** 行首的小图标：一眼分清新增 / 修改 / 删除 */
function ActionIcon({ action }: { action: DeliveryAction }) {
  if (action === 'created') return <FilePlus2 size={11} className="shrink-0 text-ok-deep" />
  if (action === 'deleted') return <FileX2 size={11} className="shrink-0 text-danger" />
  return <FilePenLine size={11} className="shrink-0 text-ink-faint" />
}

const actionLabel = (action: DeliveryAction): string =>
  action === 'created' ? t('新增') : action === 'deleted' ? t('删除') : t('修改')

/** 超级文档 id 是 uuid；节点 id 也是 uuid，面板只用来判断「这一截是不是 uuid」 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * 交付行显示的落点名：超级文档给反查出来的标题（payload.name），其余给路径本身；
 * uuid 形态且带 note 时用 note（模型通常把标题写在 note 里），最后才是原始 path。
 */
function labelOf(file: DeliveryFile, payload: ChipPayload | null): string {
  if (payload?.type === 'super' && payload.name) return payload.name
  const base = file.path.replace(/\\/g, '/').trim().split('/').pop() ?? file.path
  return UUID_RE.test(base) && file.note ? file.note : file.path
}

/** 来源行右端挂个域名，比整条 URL 好认，也不会把标题挤没 */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/**
 * 候选落点的磁盘复核：按顺序问一遍，**第一个真存在的**就是要开的那份。
 *
 * 交付账里的工作区路径没有唯一解释（见 deliveryChip 的 workspaceRels），所以不能只
 * stat 一条：只查合约口径那条，用户手上真实存在、由 files.* 写出来的文件就永远打不开
 * ——2026-12-04 用户报的就是这个（四份 browser 实测产物全在 `users/{uid}/workspace/`）。
 *
 * 降级只看「明确不在」：桥不在、主进程拒绝 stat（ok:false）都算「没探出来」，
 * 停在当前候选上保持可点——宁可让 opener 自己报错，也不误伤一份其实还在的文件。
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

/** 网页来源也先验一次协议：非 http(s) 在渲染层同样降级成裸文本 */
function webProblemOf(url: string): string | null {
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:' ? null : '只支持 http(s) 链接'
  } catch {
    return '链接格式不合法'
  }
}

/** 没有副栏时的旧打开路径：文件仍交本地打开器，其余走进页签 opener。 */
function openDelivered(payload: ChipPayload, onOpenFile?: (pathOrRel: string, title?: string) => void) {
  if (payload.type === 'local') {
    onOpenFile?.(payload.path ?? '', payload.title)
    return
  }
  openChipRef(payload)
}

/** note 的同一份行内渲染：可点与降级两种行共用，避免样式分叉 */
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
 * 一条文件交付：先判可点性，再决定画按钮还是裸文本。
 *
 * 判定放在这一层（而不是父组件遍历时算一遍）是为了让每一行只算一次——
 * 定位要查数据树、磁盘复核要发 IPC，都不该在每次父组件重渲染时重复。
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
          title={`${file.path} · ${blocked ?? '打不开'}`}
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
          if (side) {
            side.openDelivery(payload)
            return
          }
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
  // memo 挡住了父组件的重渲染：语言切换要自己订阅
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
                      if (side) {
                        side.openDelivery({ type: 'web', url: s.url, title: s.title })
                        return
                      }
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

/**
 * 多文件合并卡的「文件列表」：父节点直接挂载 >5 个文件时由拓扑渲染层显示。
 *
 * 这是纯展示层：文件节点和边仍然在 store 里；列表行的「分离」只是调用已有的断线通道，
 * 断线后文件卡会按正常的派生规则重新出现。列表本身限高，每页最多 10 条。
 */

import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, FolderOpen, Layers, Unlink2 } from 'lucide-react'
import { FileTypeIcon } from '../FileTypeIcon'
import { t } from '../../../i18n'
import { resolveFileUrlRef } from '../../../learn/pathAliases'
import { userAbsPath } from '../../../lib/storage'
import { native } from '../../../lib/native'
import { WheelStop } from './CanvasCardRows'
import type { CardView } from './structureView'
import {
  FILE_BUNDLE_HEADER,
  FILE_BUNDLE_MAX_ROWS,
  FILE_BUNDLE_PAGE_SIZE,
  FILE_BUNDLE_PAGER,
  FILE_BUNDLE_ROW,
} from './structureView/fileBundle'

export function FileBundleList({
  card,
  goalId,
  onOpenFileNode,
  onDisconnect,
  onEnterScope,
  onToast,
}: {
  card: CardView
  goalId?: string
  onOpenFileNode?: (nodeUuid: string) => void
  onDisconnect?: (fromUuid: string, toUuid: string) => unknown
  /** 进入这个文件行的渲染子域：以该文件为根，看它的整棵后代子树 */
  onEnterScope?: (ownerNodeId: string, ownerTitle: string) => void
  onToast?: (msg: string) => void
}) {
  const items = card.fileBundle?.items ?? []
  const [page, setPage] = useState(0)
  const pages = Math.max(1, Math.ceil(items.length / FILE_BUNDLE_PAGE_SIZE))

  const revealItem = (item: { uuid: string; url: string }) => {
    const ref = resolveFileUrlRef(item.url, { goalId, nodeId: item.uuid })
    const abs = ref?.kind === 'absolute' ? ref.path : ref ? userAbsPath(ref.path) : null
    if (!abs) {
      onToast?.(t('文件路径还没准备好，暂时无法打开所在文件夹'))
      return
    }
    void native()
      .local.reveal(abs)
      .then((r) => {
        if (!r.ok) onToast?.(r.error || t('无法打开文件所在位置'))
      })
      .catch(() => onToast?.(t('无法打开文件所在位置')))
  }

  useEffect(() => {
    setPage((p) => Math.min(p, pages - 1))
  }, [pages])

  if (!items.length) return null
  const start = page * FILE_BUNDLE_PAGE_SIZE
  const visible = items.slice(start, start + FILE_BUNDLE_PAGE_SIZE)

  return (
    <div
      className="mt-1 shrink-0 border-t border-line/40"
      style={{ height: FILE_BUNDLE_HEADER + Math.min(FILE_BUNDLE_MAX_ROWS, items.length) * FILE_BUNDLE_ROW + (items.length > FILE_BUNDLE_MAX_ROWS ? FILE_BUNDLE_PAGER : 0) }}
    >
      <div
        className="flex items-center justify-between gap-2 px-3 text-[9.5px] text-ink-faint"
        style={{ height: FILE_BUNDLE_HEADER }}
      >
        <span>{t('挂载文件')}</span>
        <span className="flex items-center gap-1.5">
          <span className="text-ink-faint/70">{t('拖节点挂下级')}</span>
          <span>{items.length}</span>
        </span>
      </div>

      <WheelStop
        className="overflow-y-auto"
        style={{ maxHeight: FILE_BUNDLE_MAX_ROWS * FILE_BUNDLE_ROW }}
      >
        {visible.map((item) => (
          <div
            key={item.uuid}
            data-file-bundle-file-id={item.uuid}
            data-file-bundle-file-title={item.title}
            title={t('把节点拖到这一行，可挂成这个文件的下级')}
            className="flex items-center gap-1.5 rounded px-2.5 text-[10.5px] text-ink-soft transition-colors hover:bg-line/20"
            style={{ height: FILE_BUNDLE_ROW }}
          >
            <button
              type="button"
              title={t('打开这个文件节点')}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded px-1 text-left transition-colors hover:bg-line/50 hover:text-seal"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                if (onOpenFileNode) onOpenFileNode(item.uuid)
                else onToast?.(t('无法打开文件节点'))
              }}
            >
              <FileTypeIcon name={item.url} size={12} />
              <span className="min-w-0 flex-1 truncate">{item.title}</span>
            </button>
            {item.scope && onEnterScope && (
              <button
                type="button"
                title={t('进入这个文件的子域')}
                className="flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded px-1 text-[9.5px] text-ink-faint transition-colors hover:bg-seal/10 hover:text-seal"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  onEnterScope(item.scope!.ownerNodeId, item.title)
                }}
              >
                <Layers size={10} />
                <span>{t('子域')} {item.scope.childCount}</span>
              </button>
            )}
            {!!item.url && !/^https?:\/\//i.test(item.url) && (
              <button
                type="button"
                title={t('在系统资源管理器中打开')}
                aria-label={t('在系统资源管理器中打开')}
                className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-ink-faint transition-colors hover:bg-line/60 hover:text-seal"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  revealItem(item)
                }}
              >
                <FolderOpen size={10} />
              </button>
            )}
            <button
              type="button"
              title={t('解除与父节点的连接')}
              className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-ink-faint transition-colors hover:bg-seal/10 hover:text-seal"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                const r = onDisconnect?.(card.uuid, item.uuid)
                if (r && typeof r === 'object' && 'error' in r && r.error) onToast?.(String(r.error))
              }}
            >
              <Unlink2 size={11} />
            </button>
          </div>
        ))}
      </WheelStop>

      {items.length > FILE_BUNDLE_PAGE_SIZE && (
        <div
          className="flex items-center justify-center gap-2 border-t border-line/30 text-[9.5px] text-ink-faint"
          style={{ height: FILE_BUNDLE_PAGER }}
        >
          <button
            type="button"
            title={t('上一页')}
            className="flex h-4 w-4 cursor-pointer items-center justify-center rounded hover:bg-line/60 disabled:cursor-default disabled:opacity-30"
            disabled={page <= 0}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              setPage((p) => Math.max(0, p - 1))
            }}
          >
            <ChevronLeft size={10} />
          </button>
          <span>
            {page + 1} / {pages}
          </span>
          <button
            type="button"
            title={t('下一页')}
            className="flex h-4 w-4 cursor-pointer items-center justify-center rounded hover:bg-line/60 disabled:cursor-default disabled:opacity-30"
            disabled={page >= pages - 1}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              setPage((p) => Math.min(pages - 1, p + 1))
            }}
          >
            <ChevronRight size={10} />
          </button>
        </div>
      )}
    </div>
  )
}

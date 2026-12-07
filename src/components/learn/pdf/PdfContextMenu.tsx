/**
 * PDF 浏览界面的右键菜单（fixed 贴指针，与资源管理器 RowMenu / 文档右键菜单同一套
 * 骨架：useDismissOn 收起、useClampToViewport 夹视口）。
 *
 * 一级菜单只放「这一下要对文档做什么」：复制选段 / 创建节点 / OCR 与文字层。
 * 原来平铺的三项 OCR 调试动作收进二级，阅读时不再被调试入口占满一屏。
 */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight, Copy, Eraser, FolderPlus, ScanSearch, Tags } from 'lucide-react'
import { useClampToViewport, useDismissOn } from '../../../lib/useDismiss'
import { t } from '../../../i18n'

const MENU_ITEM = 'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] transition'

export interface PdfMenuState {
  x: number
  y: number
  /** 右键落点所在的页（挂贴诊断对着那一页看） */
  pageNum: number
  /** 右键时页面里选中的文字（没有就是空串） */
  selectionText?: string
}

interface Props {
  menu: PdfMenuState | null
  onClose: () => void
  onClearOcrCache: () => void
  onInspectOcr: (pageNum: number) => void
  /** 挂贴文字显隐（调试态），点击切换 */
  showOcrText: boolean
  onToggleOcrText: () => void
  /** 把当前页这一份 PDF 建成文件节点 */
  onCreateNode: () => void
  /** 复制右键时选中的文字 */
  onCopySelection: (text: string) => void
}

export function PdfContextMenu({
  menu,
  onClose,
  onClearOcrCache,
  onInspectOcr,
  showOcrText,
  onToggleOcrText,
  onCreateNode,
  onCopySelection,
}: Props) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [ocrOpen, setOcrOpen] = useState(false)
  const closeTimer = useRef<number | undefined>(undefined)

  useDismissOn({ onClose })
  useClampToViewport(ref, menu)

  // 换一次右键现场就把二级菜单收回去（上一份文档的展开态不该跟过来）
  useEffect(() => {
    setOcrOpen(false)
    if (closeTimer.current !== undefined) {
      window.clearTimeout(closeTimer.current)
      closeTimer.current = undefined
    }
  }, [menu])

  useEffect(
    () => () => {
      if (closeTimer.current !== undefined) window.clearTimeout(closeTimer.current)
    },
    [],
  )

  if (!menu) return null

  const selectionText = (menu.selectionText ?? '').trim()
  // 二级菜单从右边展开会顶出视口时改从左边展开
  const submenuLeft = menu.x + 210 + 214 > window.innerWidth

  const openOcr = () => {
    if (closeTimer.current !== undefined) {
      window.clearTimeout(closeTimer.current)
      closeTimer.current = undefined
    }
    setOcrOpen(true)
  }
  const closeOcrSoon = () => {
    if (closeTimer.current !== undefined) return
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = undefined
      setOcrOpen(false)
    }, 160)
  }

  return createPortal(
    <div
      ref={ref}
      role="menu"
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      style={{ left: menu.x, top: menu.y }}
      className="moji-in-soft fixed z-[9999] min-w-[210px] max-w-[240px] rounded-lg border border-line-strong bg-card p-1 shadow-[0_12px_36px_rgba(31,27,23,0.24)]"
    >
      {selectionText && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onClose()
            onCopySelection(selectionText)
          }}
          className={MENU_ITEM + ' text-ink hover:bg-line/60'}
        >
          <Copy size={13} className="shrink-0 text-ink-soft" />
          {t('复制')}
        </button>
      )}

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose()
          onCreateNode()
        }}
        className={MENU_ITEM + ' text-ink hover:bg-line/60'}
      >
        <FolderPlus size={13} className="shrink-0 text-seal" />
        {t('创建节点')}
      </button>

      <span aria-hidden="true" className="my-1 block h-px bg-line" />

      <div className="relative" onMouseEnter={openOcr} onMouseLeave={closeOcrSoon}>
        <button
          type="button"
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={ocrOpen}
          onClick={() => setOcrOpen((v) => !v)}
          className={MENU_ITEM + ` text-ink hover:bg-line/60 ${ocrOpen ? 'bg-line/50' : ''}`}
        >
          <ScanSearch size={13} className="shrink-0 text-ink-soft" />
          {t('OCR 与文字层')}
          <ChevronRight size={13} className="ml-auto shrink-0 text-ink-faint" />
        </button>

        {ocrOpen && (
          <div
            role="menu"
            className="absolute top-0 z-10 min-w-[214px] rounded-lg border border-line-strong bg-card p-1 shadow-[0_12px_36px_rgba(31,27,23,0.24)]"
            style={submenuLeft ? { right: '100%', marginRight: 2 } : { left: '100%', marginLeft: 2 }}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onClose()
                onInspectOcr(menu.pageNum)
              }}
              className={MENU_ITEM + ' text-ink hover:bg-line/60'}
            >
              <ScanSearch size={13} className="shrink-0 text-ink-soft" />
              {t('查看本页 OCR 识别详情')}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onClose()
                onToggleOcrText()
              }}
              className={MENU_ITEM + ' text-ink hover:bg-line/60'}
            >
              <Tags size={13} className="shrink-0 text-ink-soft" />
              {showOcrText ? t('隐藏挂贴文字') : t('显示挂贴文字（对齐调试）')}
            </button>
            <span aria-hidden="true" className="my-1 block h-px bg-line" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onClose()
                onClearOcrCache()
              }}
              className={MENU_ITEM + ' text-ink hover:bg-line/60'}
            >
              <Eraser size={13} className="shrink-0 text-ink-soft" />
              {t('清除本文档 OCR 缓存')}
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}

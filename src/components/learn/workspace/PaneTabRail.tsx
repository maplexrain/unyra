/**
 * 副栏形态里的**竖排页签列表**：文档区右列最左那一条。
 *
 * 它不是第二套页签系统——列表里的每一项就是文档区那一枚页签本身（同一批 LearnTab、
 * 同一个 activeId、同一套关闭/激活回调），所以「关掉副栏页签还在」是结构性的：
 * 关副栏只让这条列表不画，页签实体一动没动。
 *
 * 为什么不像顶栏那条一样复用 TabBar：那一条的固定区/滚动区/高亮滑条/拖拽几何全是
 * 横向的（见 tabbar/barGeometry），竖过来等于重画一套几何，还不如就写这一条窄列表。
 * 相应地，副栏形态里不提供拖动排序（排序只在顶部形态做），列表顺序与顶栏一致。
 */
import { PanelRightClose, X } from 'lucide-react'
import { useRef, type PointerEvent as ReactPointerEvent } from 'react'
import type { LearnStore, LearnTab } from '../../../learn/types'
import { isTabPinned, tabKey, tabTitle } from '../../../learn/tabs'
import { getNode } from '../../../learn/v4/selectors'
import { setAgentPanePct, getAgentPane } from './agentPane'
import { TabTypeIcon } from '../tabbar/TabIcons'
import { t } from '../../../i18n'

/** 网页页签的活标题/站点图标（加载完才有，见 WebTabLayer 的 WebTabMeta） */
type WebMetaOf = (tab: LearnTab) => { title?: string; favicon?: string; loading?: boolean } | undefined

export function PaneTabRail({
  tabs,
  activeId,
  store,
  examTitle,
  tabTrails,
  webMetaOf,
  unsaved,
  onActivate,
  onClose,
  onCollapse,
}: {
  tabs: LearnTab[]
  activeId: string | null
  store: LearnStore
  /** 试卷副本页的标题要现算（见 paneInfo 的同名入参） */
  examTitle: (examId: string, attemptId: string) => string | undefined
  tabTrails: Record<string, string>
  webMetaOf?: WebMetaOf
  unsaved: ReadonlySet<string>
  onActivate: (id: string) => void
  onClose: (id: string) => void
  onCollapse: () => void
}) {
  const railRef = useRef<HTMLDivElement | null>(null)
  const resizingRef = useRef(false)
  /** 标题口径与顶栏那条页签栏同源（tabTitle），换形态不该换名字 */
  const titleOf = (tab: LearnTab): string =>
    tabTitle(
      tab.ref,
      (id) => getNode(store, id)?.title,
      examTitle,
      (vid) => getNode(store, vid)?.title ?? store.videos?.find((v) => v.id === vid)?.title,
    )

  /**
   * 拖左缘调宽：指针在文档区里的横向位置反推副栏占比。
   * 量的父级就是文档区那一层（这条列表是它的绝对定位子元素，见 GroupBody 的 data-doc-split）。
   */
  const resizeTo = (clientX: number) => {
    const area = railRef.current?.parentElement
    if (!area) return
    const rect = area.getBoundingClientRect()
    if (rect.width <= 0) return
    setAgentPanePct(((rect.right - clientX) / rect.width) * 100)
  }

  const onHandleDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    resizingRef.current = true
    resizeTo(e.clientX)
  }

  return (
    <div
      ref={railRef}
      data-pane-tab-rail
      className="absolute inset-y-0 z-20 flex flex-col overflow-hidden border-l border-line/70 bg-paper"
      style={{ left: 'var(--moji-pane-left)', width: 'var(--moji-pane-rail)' }}
    >
      {/* 左缘的拖拽把手：与 ChatSplitPane 当年那条同一条手感，只是现在量的是文档区 */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t('调整副栏宽度')}
        title={t('拖动调整副栏宽度')}
        tabIndex={0}
        data-pane-resize
        onPointerDown={onHandleDown}
        onPointerMove={(e) => {
          if (resizingRef.current && e.currentTarget.hasPointerCapture(e.pointerId)) resizeTo(e.clientX)
        }}
        onPointerUp={(e) => {
          resizingRef.current = false
          if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
          e.preventDefault()
          const step = e.shiftKey ? 6 : 3
          // 左箭头 = 副栏变宽
          setAgentPanePct(getAgentPane().pct + (e.key === 'ArrowLeft' ? step : -step))
        }}
        className="absolute left-0 top-0 z-10 h-full w-1.5 -translate-x-1/2 cursor-col-resize bg-transparent transition hover:bg-seal/25 focus-visible:bg-seal/25 focus-visible:outline-none"
      />

      {/* 头：收起副栏（只还原排布，页签一个不关） */}
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line/70 pl-2.5 pr-1">
        <span className="min-w-0 flex-1 truncate text-[11px] font-medium tracking-wide text-ink-faint">
          {t('页签')}
        </span>
        <button
          type="button"
          onClick={onCollapse}
          title={t('收起副栏（页签都还在）')}
          aria-label={t('收起副栏')}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-soft transition hover:bg-line/50 hover:text-ink-strong"
        >
          <PanelRightClose size={14} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {tabs.map((tab) => {
          const on = tab.id === activeId
          const meta = webMetaOf?.(tab)
          const hint = tabTrails[tabKey(tab.ref)] ?? ''
          return (
            <div
              key={tab.id}
              data-pane-tab={tab.id}
              data-pane-tab-active={on ? '' : undefined}
              className={
                'group flex items-start gap-1.5 border-l-2 py-1.5 pl-2 pr-1 transition ' +
                (on
                  ? 'border-seal bg-seal/[0.07]'
                  : 'border-transparent hover:bg-line/35')
              }
            >
              <button
                type="button"
                onClick={() => onActivate(tab.id)}
                title={meta?.title || titleOf(tab)}
                aria-current={on ? 'page' : undefined}
                className="flex min-w-0 flex-1 items-start gap-1.5 text-left"
              >
                <span className="mt-0.5 shrink-0 text-ink-soft">
                  <TabTypeIcon tab={tab.ref} favicon={meta?.favicon} loading={meta?.loading} />
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    className={
                      'block truncate text-[12px] leading-[18px] ' +
                      (on ? 'font-medium text-ink-strong' : 'text-ink-soft')
                    }
                  >
                    {titleOf(tab)}
                  </span>
                  {hint ? (
                    <span className="block truncate text-[10px] leading-4 text-ink-faint">{hint}</span>
                  ) : null}
                </span>
              </button>
              {isTabPinned(tab) ? null : (
                <button
                  type="button"
                  onClick={() => onClose(tab.id)}
                  title={t('关闭')}
                  aria-label={t('关闭')}
                  className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-ink-faint opacity-0 transition group-hover:opacity-100 hover:bg-line/60 hover:text-ink-strong focus-visible:opacity-100"
                >
                  <X size={12} />
                </button>
              )}
              {unsaved.has(tab.id) ? (
                <span
                  aria-label={t('有未保存的改动')}
                  title={t('有未保存的改动')}
                  className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-seal"
                />
              ) : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}

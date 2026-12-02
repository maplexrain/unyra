/**
 * 智能体页里**副栏**的顶部：**同一条页签栏搬下来的落点** + 右侧「收起副栏」+ 两列之间的拖宽条。
 *
 * 口径（用户 2026-12-02 三轮纠正后的最终版）：
 * - 全应用**同时只有一条页签栏**：副栏开着时它整条搬到副栏顶部，顶栏中段空着；
 *   关掉副栏再搬回去。所以这里不画自己的 <TabBar>，只把它接在 `children` 里落地——
 *   条里那批页签、那两颗应用页（设置 / 智能体）跟着一起搬，不会出现「顶栏一份、副栏一份」；
 * - 条要**水平放在副栏顶部**，不是竖排左列（上一版做成左侧竖排列表被明确否掉）；
 * - 条里点亮的是**副栏自己的激活**（agentPane.tabId），与全局激活分离；
 * - 条里的文档页签照样过滤掉设置与智能体（它们只出现在栏首那两颗入口上）。
 */
import { PanelRightClose } from 'lucide-react'
import type { ReactNode } from 'react'
import { t } from '../../../i18n'
import { closeAgentPane, setAgentPanePct } from './agentPane'

export interface PaneStripArgs {
  /** 那条页签栏（由 GroupBody 现算后交进来，与顶栏形态是同一个元素） */
  children: ReactNode
  /** 副栏当前占比（拖宽条的起点） */
  pct: number
}

export function PaneStrip({ children, pct }: PaneStripArgs) {
  return (
    <>
      <div
        data-doc-pane-strip=""
        className="absolute top-0 right-0 z-20 flex h-10 items-center gap-1 border-b border-line/60 bg-paper pr-1.5"
        // 左边界由 CSS 变量给（左列宽，见 workspace.css 的 [data-doc-split]）
        style={{ left: 'var(--moji-pane-left)' }}
      >
        {/* 栏本体：与顶栏里那块 `.topbar-tabs` 同一种容器职责——给这条栏一个确定宽度，
            页签多了就在条内横向滚动，不会压到右边的「收起副栏」 */}
        <div className="flex min-w-0 flex-1 items-stretch overflow-hidden">{children}</div>
        <button
          type="button"
          onClick={() => closeAgentPane()}
          title={t('收起副栏')}
          aria-label={t('收起副栏')}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-ink-faint transition hover:bg-ink/6 hover:text-ink-strong cursor-pointer"
        >
          <PanelRightClose size={15} />
        </button>
      </div>

      {/*
        两列之间的抓取条：拖动改宽度（只改百分比，收口在 agentPane 的 clamp 里）。
        窄窄一条，压在两列的分界线上，不挡正文里的选择与点击。
      */}
      <div
        data-doc-pane-grab=""
        title={t('拖动调整副栏宽度')}
        className="absolute top-0 bottom-0 z-20 w-1.5 cursor-col-resize hover:bg-seal/30"
        style={{ left: 'calc(var(--moji-pane-left) - 0.1875rem)' }}
        onPointerDown={(e) => {
          const box = e.currentTarget.parentElement
          if (!box) return
          const width = box.getBoundingClientRect().width
          if (width <= 0) return
          const startX = e.clientX
          const startPct = pct
          e.currentTarget.setPointerCapture(e.pointerId)
          const move = (ev: PointerEvent) => {
            // 往左拖 = 副栏变宽：位移取反，再按格子宽度换算成百分比
            setAgentPanePct(startPct + ((startX - ev.clientX) / width) * 100)
          }
          const up = () => {
            window.removeEventListener('pointermove', move)
            window.removeEventListener('pointerup', up)
          }
          window.addEventListener('pointermove', move)
          window.addEventListener('pointerup', up)
        }}
      />
    </>
  )
}

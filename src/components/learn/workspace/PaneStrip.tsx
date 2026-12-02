/**
 * 智能体页里**副栏**的顶部：一条**水平页签条**（与顶栏那条同一个组件，见 groupTabBar）
 * + 右侧「收起副栏」+ 两列之间的拖宽条。
 *
 * 口径（用户 2026-12-02 纠正版）：
 * - 条要**水平放在副栏顶部**，不是竖排左列（上一版做成左侧竖排列表被明确否掉）；
 * - 条里的页签点亮的是**副栏自己的激活**（agentPane.tabId），与全局激活分离；
 * - 条里没有设置与智能体两页（它们走顶栏两颗入口，见 stripAppPages）。
 */
import { PanelRightClose } from 'lucide-react'
import type { LearnTab } from '../../../learn/types'
import { t } from '../../../i18n'
import type { GroupBodyCtx } from './GroupBodyCtx'
import { renderGroupTabBar } from './groupTabBar'
import { closeAgentPane, setAgentPanePct } from './agentPane'

export interface PaneStripArgs {
  ctx: GroupBodyCtx
  /** 要画在条上的页签（已过滤掉设置/智能体） */
  tabs: LearnTab[]
  /** 点亮哪一枚：副栏自己的激活 */
  activeId: string | null
  /** 副栏当前占比（拖宽条的起点） */
  pct: number
  /** 点某一枚：只换副栏自己的激活，不动全局激活 */
  onActivate: (id: string) => void
  focused: boolean
}

export function PaneStrip({ ctx, tabs, activeId, pct, onActivate, focused }: PaneStripArgs) {
  return (
    <>
      <div
        data-doc-pane-strip=""
        className="absolute top-0 right-0 z-20 flex h-10 items-center gap-1 border-b border-line/60 bg-paper pr-1.5"
        // 左边界由 CSS 变量给（左列宽，见 workspace.css 的 [data-doc-split]）
        style={{ left: 'var(--moji-pane-left)' }}
      >
        <div className="min-w-0 flex-1">
          {renderGroupTabBar(ctx, { tabs, activeId, onActivate, focused })}
        </div>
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

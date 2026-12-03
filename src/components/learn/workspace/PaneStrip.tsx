/**
 * 智能体页里**副栏**的顶部：**同一条页签栏搬下来的落点** + 右侧「收起副栏」+ 两列之间的拖宽条。
 *
 * 口径（用户 2026-12-02 四轮纠正后的最终版）：
 * - 全应用**同时只有一条页签栏**：副栏开着时它整条搬到副栏顶部，顶栏中段只留那两颗
 *   应用入口（设置 / 智能体，它们钉在顶栏、不跟栏走）；关掉副栏再搬回去。
 *   所以这里不画自己的 <TabBar>，只把它接在 `children` 里落地——条里是**文档页签**，
 *   不会出现「顶栏一份、副栏一份」；
 * - 条要**水平放在副栏顶部**，不是竖排左列（上一版做成左侧竖排列表被明确否掉）；
 * - 条里点亮的是**副栏自己的激活**（agentPane.tabId），与全局激活分离；
 * - 高度必须**撑满**这 40px（`items-stretch`，不是 `items-center`）：栏里的页签是
 *   `h-full` 撑高的，容器一旦按内容高度对齐，页签就只剩二十来像素，下边框也跟着浮在半空
 *   （用户 2026-12-02「侧边栏时 tab 没有满高」）。
 */
import { PanelRightClose } from 'lucide-react'
import type { ReactNode } from 'react'
import { t } from '../../../i18n'
import { holdLayout, releaseLayout } from '../../../lib/layoutHold'
import { clampAgentPanePct, closeAgentPane, setAgentPaneLivePct, setAgentPanePct } from './agentPane'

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
        className="absolute top-0 right-0 z-20 flex h-10 items-stretch gap-1 border-b border-line/60 bg-paper pr-1.5"
        // 左边界由 CSS 变量给（左列宽，见 workspace.css 的 [data-doc-split]）
        style={{ left: 'var(--moji-pane-left)' }}
      >
        {/* 栏本体：与顶栏里那块 `.topbar-tabs` 同一种容器职责——给这条栏一个确定宽度，
            页签多了就在条内横向滚动，不会压到右边的「收起副栏」 */}
        <div className="flex h-full min-w-0 flex-1 items-stretch overflow-hidden">{children}</div>
        <button
          type="button"
          onClick={() => closeAgentPane()}
          title={t('收起副栏')}
          aria-label={t('收起副栏')}
          className="flex size-7 shrink-0 cursor-pointer items-center justify-center self-center rounded-md text-ink-faint transition hover:bg-ink/6 hover:text-ink-strong"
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
          /*
           * 拖动期间关掉两列的几何补间（见 workspace.css 的 [data-doc-resizing]）：
           * 每一帧都在改 --moji-pane-left，带 0.26s 缓动会变成「跟着手慢慢飘」。
           */
          box.setAttribute('data-doc-resizing', '')
          /*
           * 「先别量」：聊天列的 useMsgRail 每帧都会被 ResizeObserver 叫醒、跑一趟全页测量，
           * 量到的还是中间帧（见 lib/layoutHold 的说明）。拖动期间关门，松手放门，
           * 那次收尾测量照常补上。
           */
          holdLayout()

          /*
           * **拖动只写 CSS 变量，不写 store**（用户 2026-12-03 报拖宽卡顿）：
           * setAgentPanePct 会 emit，订阅方（GroupBodyHost）每次都要重渲染整棵 GroupBody
           * ——连聊天保活层、页签条、文档正文一起吃进去，60~120Hz 的 pointermove 根本扛不住。
           * 这里就地改 `--moji-pane-left`（只触发一次布局，不触发 React diff），
           * 松手时再把最终值提交一次给 store，让状态与画面一致。
           */
          let livePct = startPct
          let frame = 0
          const paint = () => {
            frame = 0
            box.style.setProperty('--moji-pane-left', `${100 - livePct}%`)
            // 同时也写进模块级：拖到一半若有别处重渲染，GroupBody 读到的是这一份，不会弹回旧宽度
            setAgentPaneLivePct(livePct)
          }
          const move = (ev: PointerEvent) => {
            // 往左拖 = 副栏变宽：位移取反，再按格子宽度换算成百分比
            livePct = clampAgentPanePct(startPct + ((startX - ev.clientX) / width) * 100)
            if (!frame) frame = requestAnimationFrame(paint)
          }
          const up = () => {
            if (frame) cancelAnimationFrame(frame)
            frame = 0
            box.removeAttribute('data-doc-resizing')
            releaseLayout()
            window.removeEventListener('pointermove', move)
            window.removeEventListener('pointerup', up)
            window.removeEventListener('pointercancel', up)
            /*
             * 提交最终宽度；变量不用摘——React 重渲染会把它写成同一个值，
             * 先摘再提交反而会有一帧掉回 0（整列闪一下）。
             * 顺序：先把实时值交给 store（emit 一次），再清掉模块级实时值，
             * 这样松手后的渲染读到的已经是新 pct。
             */
            if (livePct !== startPct) setAgentPanePct(livePct)
            setAgentPaneLivePct(null)
          }
          window.addEventListener('pointermove', move)
          window.addEventListener('pointerup', up)
          window.addEventListener('pointercancel', up)
        }}
      />
    </>
  )
}

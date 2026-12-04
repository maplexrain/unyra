/**
 * 智能体页里**副栏**的顶部：**同一条页签栏搬下来的落点** + 两列之间的拖宽条。
 *
 * 口径（用户 2026-12-02 四轮纠正后的最终版，2026-12-04 再调一次）：
 * - 全应用**同时只有一条页签栏**：副栏开着时它整条搬到副栏顶部，顶栏中段只留那两颗
 *   应用入口（设置 / 智能体，它们钉在顶栏、不跟栏走）；关掉副栏再搬回去。
 *   所以这里不画自己的 <TabBar>，只把它接在 `children` 里落地——条里是**文档页签**，
 *   不会出现「顶栏一份、副栏一份」；
 * - 条要**水平放在副栏顶部**，不是竖排左列（上一版做成左侧竖排列表被明确否掉）；
 * - 条里点亮的是**副栏自己的激活**（agentPane.tabId），与全局激活分离；
 * - 「收起副栏」按钮**不在右上角了**（用户 2026-12-04）：它搬到栏首、紧跟在形态切换
 *   按钮后面（见 PaneToggle 的 renderPaneClose 与 TabBar 的 afterLeading）。这颗按钮
 *   与形态切换**职责不同**：形态切换收栏后跳到正在打开的那枚页签，它收栏后人还留在
 *   智能体页。所以这里不再有右上角那颗，条一直铺到右边界；
 * - 高度必须**撑满**这 40px（`items-stretch`，不是 `items-center`）：栏里的页签是
 *   `h-full` 撑高的，容器一旦按内容高度对齐，页签就只剩二十来像素，下边框也跟着浮在半空
 *   （用户 2026-12-02「侧边栏时 tab 没有满高」）。
 */
import type { ReactNode } from 'react'
import { useRef } from 'react'
import { t } from '../../../i18n'
import { holdLayout, releaseLayout } from '../../../lib/layoutHold'
import { clampAgentPanePct, effectiveAgentPanePct, setAgentPaneLivePct, setAgentPanePct } from './agentPane'
import {
  collectPaneGeometry,
  flushPendingPaneGeometry,
  handBackPaneGeometry,
  paintPaneGeometry,
} from './paneDragGeometry'

export interface PaneStripArgs {
  /** 那条页签栏（由 GroupBody 现算后交进来，与顶栏形态是同一个元素；栏首两颗按钮都在里面） */
  children: ReactNode
}

export function PaneStrip({ children }: PaneStripArgs) {
  /** 拖宽时要把这条栏自己的 left 一起跟着写（见 paneDragGeometry） */
  const stripRef = useRef<HTMLDivElement | null>(null)
  return (
    <>
      <div
        ref={stripRef}
        data-doc-pane-strip=""
        className="absolute top-0 right-0 z-20 flex h-10 items-stretch gap-1 border-b border-line/60 bg-paper"
        // 左边界由 CSS 变量给（左列宽，见 workspace.css 的 [data-doc-split]）
        style={{ left: 'var(--moji-pane-left)' }}
      >
        {/* 栏本体：与顶栏里那块 `.topbar-tabs` 同一种容器职责——给这条栏一个确定宽度，
            页签多了就在条内横向滚动。栏首两颗按钮（形态切换 / 收起副栏）在 children 里。
            这里**不能 overflow-hidden**：切形态时栏会从旧容器一路飞进来，裁在副栏左边界上
            就只能看到它最后突然出现（见 workspace/tabBarMorph）。页签自身的溢出由 TabStrip
            的 overflow-x-auto 收住，TabBar 根节点再用 max-w-full 把宽度压在栏内。 */}
        <div className="flex h-full min-w-0 flex-1 items-stretch overflow-visible">{children}</div>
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
          const stripEl = stripRef.current
          if (!box || !stripEl) return
          const width = box.getBoundingClientRect().width
          if (width <= 0) return
          const startX = e.clientX
          // 上一次拖宽可能还没还原完（提交排在空闲、还原排在 rAF），先结清再取原值
          flushPendingPaneGeometry(box)
          // 起点读模块里的实时值：松手那次提交可能还排在空闲队列里，props 里的 pct 已经过时
          const startPct = effectiveAgentPanePct()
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
           * **拖动只写这几十个元素的 inline 几何，既不写 store，也不改 CSS 变量**
           * （2026-12-03 报「拖宽卡顿」，2026-12-04 用 trace 定位到真凶）：
           * - 写 store：setAgentPanePct 一 emit，整棵 GroupBody 重渲染，pointermove 扛不住；
           * - 改 `--moji-pane-left`：它是**继承属性**，每帧一改，Blink 就把整棵树标记成
           *   「继承变了」，实测**每帧 35ms 全量样式重算**（Layout 只有 0.2ms）。
           * 现在每帧只写 [data-doc-right] / [data-doc-right-flex] / .moji-chat-layer 等
           * 几处几何（见 paneDragGeometry），重算范围收敛到这几十个节点。
           */
          const geom = collectPaneGeometry(box, stripEl, e.currentTarget)
          let livePct = startPct
          let frame = 0
          const paint = () => {
            frame = 0
            paintPaneGeometry(geom, `${100 - livePct}%`)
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
             * 松手这一下**别卡在手指抬起的那一刻**：提交 pct 会让 GroupBody 重渲染一遍
             * （trace 里 68ms），同步跑就是把这段全算在 pointerup 上。画面此刻已经是对的
             * （inline 几何早就写好了），所以先让手指抬起这件事立刻结束，提交排到浏览器
             * 空闲时；之后再摘 inline 几何，把几何权还给 `--moji-pane-left`。
             */
            const commit = () => {
              if (livePct !== startPct) setAgentPanePct(livePct)
              setAgentPaneLivePct(null)
              // 等 React 把新占比写进变量、值追上来了，再把几何权还给它（否则会跳回旧宽度）
              handBackPaneGeometry(box, geom, `${100 - livePct}%`)
            }
            if (typeof window.requestIdleCallback === 'function') {
              window.requestIdleCallback(commit, { timeout: 400 })
            } else {
              window.setTimeout(commit, 0)
            }
          }
          window.addEventListener('pointermove', move)
          window.addEventListener('pointerup', up)
          window.addEventListener('pointercancel', up)
        }}
      />
    </>
  )
}

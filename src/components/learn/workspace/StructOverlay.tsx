/*
 * 这个文件负责：节点宇宙浮层——快捷键 learn.structPopout（默认 F1，见 lib/shortcuts）
 * 弹出的那扇「窗」。它不是系统窗口，是文档区上方的一层浮层：画布本体就是大纲页签里
 * 那同一个 StructureCanvas，store 与统一通道全是真的——建 / 删 / 连在浮层里发生，
 * 大纲页签（若开着）与侧栏立刻跟着动，收起浮层什么都不丢，原来那份文档原样还在原地。
 *
 * 没有抬头与关闭按钮（用户定的）：收回靠再按一次快捷键、Esc、或点浮层外的暗处。
 * 遮罩与面板的质感都在 styles/topology.css（.topo-overlay / .topo-window）：遮罩取
 * --color-mask 的混合——深色主题蒙黑、浅色主题蒙一层暖墨，不再靠 JS 判主题。
 *
 * 层次纪律：遮罩与面板祖先都**不带 backdrop-blur**——StructureCanvas 里有 fixed 定位的
 * 浮层（画布右键菜单、拖拽影子），带这些属性的祖先会把它们劫持成相对自己定位。
 * 入场 / 退场用 moji-fade 与 moji-struct 两套关键帧：遮罩淡入淡出，面板浮起再落下。
 * 面板比例按用户给的参考（约 91vw × 76vh，居中）。
 */
import { useCallback, useEffect, useRef } from 'react'
import type { LearnStore } from '../../../learn/types'
import type { StructureMap } from '../../../learn/structure'
import type { ExamActions, NodeDocActions } from '../explorer/types'
import OutlineView, { type CanvasChannelProps } from '../OutlineView'
import { useDismissOn } from '../../../lib/useDismiss'
import { useStructFocusTarget } from './structFocusStore'

export interface StructOverlayProps {
  /** 浮层跟着的目标：画布按它取图（弹出那一刻由 LearnWorkspace 定死，浮层不换目标） */
  goalId: string
  store: LearnStore
  onChangeStructure: (goalId: string, next: StructureMap) => void
  docs: NodeDocActions
  exams: ExamActions
  channel: CanvasChannelProps
  onToast: (msg: string) => void
  onClose: () => void
  /** 正在显示：false 时保留挂载但隐藏（keepalive，镜头与选中态不丢） */
  open?: boolean
  /** 正在收起：先播退场动画，宿主不卸 DOM，只隐藏 */
  closing?: boolean
}

const noop = () => undefined

export default function StructOverlay({ goalId, store, onChangeStructure, docs, exams, channel, onToast, onClose, open = true, closing = false }: StructOverlayProps) {
  /**
   * 一次浏览里露过头的**新**节点：画布把 uuid 记进来，浮层真正收起时统一标已读。
   * 不即时清 NEW 徽标——用户看到的仍是「这次没读完的新东西」，
   * 关窗动作本身就是「我看过了」。
   */
  const visibleNewRef = useRef(new Set<string>())
  const wasOpenRef = useRef(open)
  const rememberVisibleNew = useCallback((nodeUuid: string) => {
    visibleNewRef.current.add(nodeUuid)
  }, [])

  useEffect(() => {
    if (open) {
      wasOpenRef.current = true
      return
    }
    if (wasOpenRef.current) {
      const ids = [...visibleNewRef.current]
      visibleNewRef.current.clear()
      for (const id of ids) channel.onMarkNodeSeen?.(id)
    } else {
      visibleNewRef.current.clear()
    }
    wasOpenRef.current = false
  }, [open, channel])

  // 换目标时上一张图里的「见过」不能算到新目标头上
  useEffect(() => {
    visibleNewRef.current.clear()
  }, [goalId])

  /**
   * 一打开就要对准的那张卡：页签右键「生成节点」建完卡后留下的请求（见 workspace/structFocusStore）。
   * 走的是大纲页签同一条路由（OutlineView → StructureCanvas → canvasCamera 的 focusCard）：
   * 镜头滑过去、选中、闪一下；画布接过手后清掉这条请求。
   */
  const { focusTarget, onFocusHandled } = useStructFocusTarget(goalId)
  // 点浮层外的暗处 / Esc 收回（滚动、缩放不收——浮层是驻留的工作面，画布滚轮缩放不该把它收走）；
  // 面板内点按 stopPropagation，不会被自己关掉。隐藏时监听回调变成 noop，避免后台误触。
  useDismissOn({ onClose: open ? onClose : noop, scroll: false, resize: false })
  /**
   * 打开页签的动作一律先收浮层：拓扑是「看一眼再决定」的浮层，
   * 点节点打开文档 / 视频 / 课堂后它不该继续盖在新页签前面。
   * 只包 onOpen*，其余查询与选中动作保持原样（浮层还要留在原地看拓扑）。
   */
  function closeFirst<T extends object>(actions: T): T {
    return new Proxy(actions, {
      get(target, key, receiver) {
        const value = Reflect.get(target, key, receiver)
        if (typeof value === 'function' && typeof key === 'string' && key.startsWith('onOpen')) {
          return (...args: unknown[]) => {
            onClose()
            return (value as (...a: unknown[]) => unknown).apply(target, args)
          }
        }
        return value
      },
    })
  }
  const docsWithClose = closeFirst(docs)
  const channelWithClose = closeFirst(channel)

  return (
    <div
      aria-hidden={!open}
      style={!open && !closing ? { display: 'none' } : undefined}
      className={
        'topo-overlay fixed inset-0 z-[80] flex items-center justify-center ' +
        (closing ? 'moji-fade-out pointer-events-none' : open ? 'moji-fade-in' : '')
      }
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.stopPropagation()}
        className={'topo-window relative flex h-[76vh] w-[91vw] overflow-hidden ' + (closing ? 'moji-struct-out' : open ? 'moji-struct-in' : '')}
      >
        <div className="relative min-h-0 flex-1">
          <OutlineView
            store={store}
            goalId={goalId}
            onChangeStructure={onChangeStructure}
            docs={docsWithClose}
            exams={exams}
            onToast={onToast}
            channel={channelWithClose}
            focusTarget={open ? focusTarget : null}
            onFocusHandled={onFocusHandled}
            onNewNodeVisible={rememberVisibleNew}
            active={open}
          />
        </div>
      </div>
    </div>
  )
}

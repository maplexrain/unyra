/**
 * 节点宇宙浮层的开 / 关状态。
 *
 * 结构页已经移除，浮层的入口变成三处共用：双击 Ctrl、快捷键、顶栏拓扑按钮，
 * 另外「打开大纲」的旧入口也从 useTabOpening 转到这里。收起不卸 DOM——保留挂载后
 * 再打开，画布镜头、选中态和展开状态都还在；只先标 closing 播 140ms 退场（见
 * styles/motion.css），160ms 后隐藏。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { LearnStore, TabRef } from '../../../learn/types'
import { tabNodeId } from '../../../learn/tabs'
import { nodeById } from '../../../learn/v4/view'
import { t } from '../../../i18n'
import { useDoubleCtrl } from '../../../lib/useDoubleCtrl'
import { useShortcut } from '../../../lib/useShortcut'
import { clearStructFocus, requestStructFocus } from './structFocusStore'

/**
 * 页签真正挂在哪张卡上：普通文档/工作区文件看 `tabNodeId`；
 * local / web 这两类虽然 `tabNodeId` 返回 null，但 `fileNodeId` 存在时
 * 它就是节点本身的那一页（例如从文件卡点开的 PDF）。
 */
function tabOwningNodeId(ref: TabRef | null | undefined): string | null {
  if (!ref) return null
  if ('fileNodeId' in ref && ref.fileNodeId) return ref.fileNodeId
  return tabNodeId(ref)
}

export interface StructOverlayState {
  /** 当前浮层对应的目标；首次打开后保留（keepalive，关闭不卸载） */
  goalId: string | null
  /** 浮层是否真的显示在用户眼前（closing 期间仍为 false） */
  open: boolean
  /** 正在播退场动画，宿主据此保留 DOM */
  closing: boolean
  /**
   * 指定目标直接弹（大纲类旧入口走这里）；第二个参数是要对准的节点。
   * `null` = 明确不带焦点（沿用上次镜头），`undefined` = 保留调用方已排队的聚焦请求。
   */
  openGoal: (goalId: string, focusNodeId?: string | null) => void
  /** 收起：先动画，结束再隐藏（保留挂载与镜头） */
  close: () => void
  /** 双击 Ctrl / 快捷键 / 顶栏按钮共用 */
  toggle: () => void
}

export function useStructOverlay({
  activeTab,
  store,
  activeGoalId,
  onToast,
}: {
  activeTab: { ref: TabRef } | null | undefined
  store: LearnStore
  activeGoalId: string | null
  onToast: (msg: string) => void
}): StructOverlayState {
  const [goalId, setGoalId] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [closing, setClosing] = useState(false)
  const timer = useRef<number | null>(null)

  const cancelClose = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
  }, [])

  const openGoal = useCallback(
    (gid: string, focusNodeId?: string | null) => {
      cancelClose()
      setClosing(false)
      setGoalId(gid)
      setOpen(true)
      // null 表示这次开窗明确不带焦点（当前页签不属于任何节点），清掉旧请求让镜头留在原地；
      // undefined 表示调用方自己已经排好聚焦请求（如网页「生成节点」），不要抢着清。
      if (focusNodeId === null) clearStructFocus()
      else if (focusNodeId) requestStructFocus(gid, focusNodeId)
    },
    [cancelClose],
  )

  const close = useCallback(() => {
    if (!open || closing) return
    cancelClose()
    setOpen(false)
    setClosing(true)
    timer.current = window.setTimeout(() => {
      timer.current = null
      setClosing(false)
    }, 160)
  }, [open, closing, cancelClose])

  useEffect(() => cancelClose, [cancelClose])

  const toggle = useCallback(() => {
    if (open) {
      close()
      return
    }
    const ref = activeTab?.ref
    const nid = tabOwningNodeId(ref)
    const tabNode = nid ? nodeById(store, nid) : null
    const gid = tabNode?.goalId ?? activeGoalId
    if (!gid) {
      onToast(t('先建一个学习目标，才有节点宇宙可看'))
      return
    }
    openGoal(gid, tabNode?.goalId === gid && nid ? nid : null)
  }, [open, close, openGoal, activeTab, store, activeGoalId, onToast])

  useDoubleCtrl(toggle)
  useShortcut('learn.structPopout', { down: toggle })

  return { goalId, open, closing, openGoal, close, toggle }
}

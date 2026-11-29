/**
 * 节点宇宙浮层的开 / 关状态。
 *
 * 结构页已经移除，浮层的入口变成三处共用：双击 Ctrl、快捷键、顶栏拓扑按钮，
 * 另外「打开大纲」的旧入口也从 useTabOpening 转到这里。收起不能再直接卸 DOM——
 * 先标 closing 播 140ms 退场（见 styles/motion.css），160ms 后再清 goal。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { LearnStore, TabRef } from '../../../learn/types'
import { tabNodeId } from '../../../learn/tabs'
import { nodeById } from '../../../learn/v4/view'
import { t } from '../../../i18n'
import { useDoubleCtrl } from '../../../lib/useDoubleCtrl'
import { useShortcut } from '../../../lib/useShortcut'

export interface StructOverlayState {
  /** 当前浮层对应的目标；null = 没弹 */
  goalId: string | null
  /** 正在播退场动画，宿主据此保留 DOM */
  closing: boolean
  /** 指定目标直接弹（大纲类旧入口走这里） */
  openGoal: (goalId: string) => void
  /** 收起：先动画，结束再清 goalId */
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
  const [closing, setClosing] = useState(false)
  const timer = useRef<number | null>(null)

  const cancelClose = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
  }, [])

  const openGoal = useCallback(
    (gid: string) => {
      cancelClose()
      setClosing(false)
      setGoalId(gid)
    },
    [cancelClose],
  )

  const close = useCallback(() => {
    if (!goalId || closing) return
    cancelClose()
    setClosing(true)
    timer.current = window.setTimeout(() => {
      timer.current = null
      setGoalId(null)
      setClosing(false)
    }, 160)
  }, [goalId, closing, cancelClose])

  useEffect(() => cancelClose, [cancelClose])

  const toggle = useCallback(() => {
    if (goalId) {
      close()
      return
    }
    const ref = activeTab?.ref
    const nid = ref ? tabNodeId(ref) : null
    const tabNode = nid ? nodeById(store, nid) : null
    const gid = tabNode?.goalId ?? activeGoalId
    if (!gid) {
      onToast(t('先建一个学习目标，才有节点宇宙可看'))
      return
    }
    openGoal(gid)
  }, [goalId, close, openGoal, activeTab, store, activeGoalId, onToast])

  useDoubleCtrl(toggle)
  useShortcut('learn.structPopout', { down: toggle })

  return { goalId, closing, openGoal, close, toggle }
}

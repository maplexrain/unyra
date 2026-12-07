/**
 * 从拓扑图的「注解统计」跳回原文：请求先落在一条进程内的小队列里，
 * 目标文档 / 网页挂载并准备好之后再来取。这样点击卡片上的注解时，
 * 不要求对应页签已经开着，也不依赖打开页签的调用是同步的。
 *
 * 队列只保留最后一次请求；请求带 TTL，避免用户只是点开列表后很久才打开页面，
 * 却突然被带到一条旧标注上。
 */
import type { Annotation } from '../../learn/types'

/** 标注落在哪种原文里：教学文档、网页节点，还是本地文件节点（PDF） */
export type AnnotationJumpTarget = 'teaching' | 'web' | 'file'
/** 到原文后做什么：滚过去闪一下，还是直接打开这条注解的编辑框 */
export type AnnotationJumpAction = 'locate' | 'edit'

export interface AnnotationJump {
  nodeId: string
  target: AnnotationJumpTarget
  action: AnnotationJumpAction
  annotation: Annotation
  createdAt: number
  nonce: number
}

const JUMP_TTL_MS = 30_000
let pending: AnnotationJump | null = null
let nextNonce = 1
const listeners = new Set<(jump: AnnotationJump) => void>()

function alive(jump: AnnotationJump | null): jump is AnnotationJump {
  return !!jump && Date.now() - jump.createdAt <= JUMP_TTL_MS
}

/** 发起一次定位请求；打开页签与这里解耦，目标组件就位后会自己消费 */
export function requestAnnotationJump(
  nodeId: string,
  annotation: Annotation,
  target: AnnotationJumpTarget,
  action: AnnotationJumpAction = 'locate',
): AnnotationJump {
  const jump: AnnotationJump = {
    nodeId,
    target,
    action,
    annotation,
    createdAt: Date.now(),
    nonce: nextNonce++,
  }
  pending = jump
  for (const listener of listeners) listener(jump)
  return jump
}

/** 目标组件当前可见时拿来试试；过期或没有请求返回 null */
export function currentAnnotationJump(): AnnotationJump | null {
  if (!alive(pending)) {
    pending = null
    return null
  }
  return pending
}

/** 定位完成：只清掉自己那一发，避免把后来的一次请求误删 */
export function finishAnnotationJump(jump: AnnotationJump): void {
  if (pending?.nonce === jump.nonce) pending = null
}

/** 订阅新请求；订阅时如果已经有一发待处理，会立刻收到 */
export function subscribeAnnotationJump(listener: (jump: AnnotationJump) => void): () => void {
  listeners.add(listener)
  const now = currentAnnotationJump()
  if (now) listener(now)
  return () => {
    listeners.delete(listener)
  }
}

/** 测试用：清空队列与订阅 */
export function resetAnnotationJumpForTest(): void {
  pending = null
  listeners.clear()
  nextNonce = 1
}

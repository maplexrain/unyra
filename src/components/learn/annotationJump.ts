/**
 * Jump back to the source from the topology diagram's 'annotation stats': the request
 * first lands in an in-process small queue, and is picked up after the target document /
 * web page mounts and is ready. This way, when clicking an annotation on a card, the
 * matching tab need not already be open, and opening the tab does not have to be a
 * synchronous call.
 *
 * The queue keeps only the latest request; requests carry a TTL, so a user who opened
 * the list long ago and only later opened the page is not suddenly taken to an old mark.
 */
import type { Annotation } from '../../learn/types'

/** What kind of source the mark lives in: teaching document, web node, or local file node (PDF) */
export type AnnotationJumpTarget = 'teaching' | 'web' | 'file'
/** What to do after reaching the source: scroll over and flash, or open this annotation's editor box directly */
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

/** Issue a locate request; opening the tab is decoupled from this; the target component consumes it once in place */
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

/** Try when the target component is currently visible; returns null if expired or there is no request */
export function currentAnnotationJump(): AnnotationJump | null {
  if (!alive(pending)) {
    pending = null
    return null
  }
  return pending
}

/** Locate done: clear only this own entry, so a later request is not mistakenly deleted */
export function finishAnnotationJump(jump: AnnotationJump): void {
  if (pending?.nonce === jump.nonce) pending = null
}

/** Subscribe to new requests; if one is already pending at subscribe time, it is delivered immediately */
export function subscribeAnnotationJump(listener: (jump: AnnotationJump) => void): () => void {
  listeners.add(listener)
  const now = currentAnnotationJump()
  if (now) listener(now)
  return () => {
    listeners.delete(listener)
  }
}

/** Test utility: clear the queue and subscriptions */
export function resetAnnotationJumpForTest(): void {
  pending = null
  listeners.clear()
  nextNonce = 1
}

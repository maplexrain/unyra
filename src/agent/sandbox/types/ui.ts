/**
 * What this file owns: the sandbox type contract's **ui (interface operations)** group —
 * requests and host implementation for toast / point / scroll / screenshot / superdoc.
 * It was split out of src/agent/sandbox/types.ts by API capability group. Shapes are unchanged
 * and everything is re-exported verbatim through the src/agent/sandbox/types.ts facade, so
 * callers keep their import paths.
 */
import type { MessageImage } from '../../types'
import type { SandboxDocKind } from '../refs'

/* ---------- ui: interface operations ---------- */

/** ui.point locate request: path already resolved to node + document; needle is the text to find in the render result */
export interface UiPointRequest {
  nodeId: string
  kind: SandboxDocKind
  /** Note name; when kind is 'note' but omitted, the UI takes the node's first note */
  note?: string
  /** Text to locate / select (the segment computed by line or regex in the source, whitespace folded) */
  needle?: string
  /** Fallback when needle is not found: scroll to this ratio position in the document (0~1) */
  fallbackRatio?: number
}

/** ui.scroll request: scroll to top / bottom, or by pixels */
export interface UiScrollRequest {
  to?: 'top' | 'bottom'
  by?: number
}

/** ui.screenshot return: the screenshot is already stored in the asset library; the image is attached to images and sent into the next hop by the runtime */
export type UiCaptureResult =
  | { ok: true; note?: string; images: MessageImage[] }
  | { ok: false; error: string }

export interface UiOps {
  toast?: (message: string) => void
  /** Open / switch to a node's document tab and locate; located says whether the locate succeeded */
  point?: (req: UiPointRequest) => Promise<{ located: boolean }> | { located: boolean }
  scroll?: (req: UiScrollRequest) => void
  capture?: () => Promise<UiCaptureResult>
  /** Root of ui.dom: the document-area element; null when no document is open (session creation fails) */
  domRoot?: () => Element | null
  /**
   * Open / switch to one super-document tab of a node (ui.superdoc).
   * opened says whether that super-document still exists — a deleted one cannot open; do not
   * silently open an empty tab.
   */
  openSuper?: (req: { nodeId: string; name: string }) => Promise<{ opened: boolean }> | { opened: boolean }
}


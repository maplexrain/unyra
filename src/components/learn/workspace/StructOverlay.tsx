/*
 * This file owns the node-universe overlay: the 'window' popped by the learn.structPopout shortcut
 * (default F1, see lib/shortcuts). It is not a system window, but a layer above the document area:
 * the canvas is the same StructureCanvas in the outline tab, and the store and unified channel are
 * real — create / delete / connect happen in the overlay, and the outline tab (if open) and side bar
 * follow immediately; collapsing the overlay loses nothing, and the original document stays as it
 * was.
 *
 * No title bar or close button (per the user): dismiss by pressing the shortcut again, Esc, or
 * clicking the dim area outside. Mask and panel styling live in styles/topology.css
 * (.topo-overlay / .topo-window): the mask blends --color-mask — dark theme tints black, light
 * theme tints a warm ink, no JS theme detection.
 *
 * Layering rule: neither the mask nor the panel ancestor carries backdrop-blur — StructureCanvas
 * has fixed-position overlays (canvas context menu, drag shadow); an ancestor with these props would
 * hijack their positioning relative to itself. Enter / exit use moji-fade and moji-struct
 * keyframes: the mask fades in/out, the panel rises and settles. Panel ratio follows the user's
 * reference (90vw × 90vh, centered).
 */
import { useCallback, useEffect, useRef } from 'react'
import type { LearnStore } from '../../../learn/types'
import type { StructureMap } from '../../../learn/structure'
import type { ExamActions, NodeDocActions } from '../explorer/types'
import OutlineView, { type CanvasChannelProps } from '../OutlineView'
import { useDismissOn } from '../../../lib/useDismiss'
import { useStructFocusTarget } from './structFocusStore'

export interface StructOverlayProps {
  /** The target the overlay follows: the canvas fetches its graph by it (pinned by LearnWorkspace at pop-up; the overlay does not switch targets). */
  goalId: string
  store: LearnStore
  onChangeStructure: (goalId: string, next: StructureMap) => void
  docs: NodeDocActions
  exams: ExamActions
  channel: CanvasChannelProps
  onToast: (msg: string) => void
  onClose: () => void
  /** Showing: when false it stays mounted but hidden (keepalive; lens and selection preserved). */
  open?: boolean
  /** Collapsing: play the exit animation first; the host does not unmount the DOM, only hides. */
  closing?: boolean
  /** Embedded inside the unified workspace window: render the canvas only, without its own overlay shell. */
  embedded?: boolean
  /** Whether this tab is the visible one inside an embedded window (pauses canvas activity while hidden). */
  active?: boolean
}

const noop = () => undefined

export default function StructOverlay({ goalId, store, onChangeStructure, docs, exams, channel, onToast, onClose, open = true, closing = false, embedded = false, active = true }: StructOverlayProps) {
  /**
   * **New** nodes that peeked into this browse: the canvas records their uuids here, and the
   * overlay marks them read in bulk when it actually collapses. The NEW badge is not cleared
   * immediately — what the user still sees is 'new things not finished reading this time', and
   * closing the window itself means 'I have seen it'.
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

  // On target switch, 'seen' from the previous graph must not be credited to the new target.
  useEffect(() => {
    visibleNewRef.current.clear()
  }, [goalId])

  /**
   * The card to line up on open: the request left after 'generate node' from the tab context menu
   * (see workspace/structFocusStore). It follows the same route as the outline tab (OutlineView →
   * StructureCanvas → canvasCamera's focusCard): lens slides over, selects, flashes; the request
   * is cleared after the canvas takes over.
   */
  const { focusTarget, onFocusHandled } = useStructFocusTarget(goalId)
  // Clicking the dim area outside / Esc collapses (scroll, zoom do not — the overlay is a resident work surface; canvas wheel zoom must not close it);
  // Inside the panel, taps stopPropagation and will not close it themselves. When hidden, the listener callback becomes a noop to avoid accidental background triggers.
  useDismissOn({ onClose: open && !embedded ? onClose : noop, scroll: false, resize: false })
  /**
   * Opening a tab always collapses the overlay first: the topology is a 'look then decide'
   * overlay; after clicking a node to open doc / video / classroom it should not keep covering
   * the new tab. Only onOpen* are wrapped; other query and selection actions stay as-is (the
   * overlay remains in place to look at the topology).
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
  const content = (
    <div className="relative min-h-0 flex-1">
      <OutlineView
        store={store}
        goalId={goalId}
        onChangeStructure={onChangeStructure}
        docs={docsWithClose}
        exams={exams}
        onToast={onToast}
        channel={channelWithClose}
        focusTarget={open && active ? focusTarget : null}
        onFocusHandled={onFocusHandled}
        onNewNodeVisible={rememberVisibleNew}
        active={open && active}
      />
    </div>
  )

  if (embedded) {
    return <div className="relative flex h-full min-h-0 w-full flex-col overflow-hidden">{content}</div>
  }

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
        className={'topo-window relative flex h-[85vh] w-[90vw] overflow-hidden ' + (closing ? 'moji-struct-out' : open ? 'moji-struct-in' : '')}
      >
        {content}
      </div>
    </div>
  )
}

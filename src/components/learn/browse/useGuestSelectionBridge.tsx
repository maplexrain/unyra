/**
 * Host-side controller for opaque-origin guest surfaces (super-doc sandbox).
 *
 * Thin adapter over the shared `useGuestBrowseSurface` browse layer: guest selection snapshots,
 * menu actions, marker hover and the host-rendered selection menu / GlossPanel / chat panel are
 * all the same implementation as web and document tabs.
 */
import type { ReactNode } from 'react'
import type { Annotation } from '../../../learn/types'
import type { UnderstandTabContext } from '../../../learn/ai/understand'
import { annotationDomKey } from '../../../learn/annotationModel'
import type { SurfaceAnnotationStore } from '../surface/useSurfaceSelection'
import { useGuestBrowseSurface, type GuestBrowseSelection } from './useGuestBrowseSurface'

export interface GuestSelectionPayload {
  text?: string
  term?: string
  occurrence?: number
  start?: number
  end?: number
  action?: string
}

export interface GuestMarkRect {
  left: number
  top: number
  width: number
  height: number
}

export interface GuestSelectionBridgeResult {
  /** Guest reported a selection / cleared it; rect is already in host viewport coordinates */
  handleBrowseSelection: (selection: GuestBrowseSelection | null) => void
  /** Guest numeric hotkey receipt while the host menu was open */
  handleGuestAction: (action: string) => void
  handleMarkAction: (id: string, actionId: string) => void
  /** Marker hovered in the guest: open the shared GlossPanel hugging this host-viewport rect */
  handleMarkHover: (id: string, rect: GuestMarkRect) => void
  /** Pointer left a guest marker: close the hover tip after a short grace period */
  handleMarkLeave: (id: string) => void
  /** Guest blank-area click: dismiss the shared GlossPanel tip */
  dismissTip: () => void
  /** Host menu open state (forwarded into the sandbox so its 1..n keys only intercept while open) */
  menuActive: boolean
  overlay: ReactNode
}

export function useGuestSelectionBridge(opts: {
  scope: string
  annotations: Annotation[]
  store: SurfaceAnnotationStore
  tab: UnderstandTabContext
  aiContext?: (term: string, occurrence?: number) => UnderstandTabContext
  onToast?: (msg: string) => void
}): GuestSelectionBridgeResult {
  const { scope, annotations, store, tab, aiContext, onToast } = opts
  const surface = useGuestBrowseSurface({
    scope,
    annotations,
    store,
    tabContext: (term, occurrence) => (aiContext ? aiContext(term, occurrence) : tab),
    saveMark: (input) => {
      store.save({
        id: input.id,
        term: input.term,
        body: '',
        occurrence: input.occurrence,
        anchor: input.anchor,
        ...(input.style ? { style: input.style } : {}),
      })
      return true
    },
    ...(onToast ? { onToast } : {}),
  })
  const { handleSelection, handleGuestAction, handleMarkHover, handleMarkLeave, dismissTip, openTip, openChatForMark, menuActive, overlay, tipPanel, chatPanel } = surface
  const handleMarkAction = (id: string, actionId: string) => {
    const anno = annotations.find((a) => annotationDomKey(a) === id) ?? annotations.find((a) => `${a.term}#${a.occurrence ?? 0}` === id)
    if (!anno) return
    const canonical = annotationDomKey(anno)
    if (actionId === 'followup') {
      openChatForMark(canonical)
      return
    }
    if (actionId === 'edit') openTip(canonical, { mode: 'browse', initialLevel: 2 })
  }
  return {
    handleBrowseSelection: handleSelection,
    handleGuestAction,
    handleMarkAction,
    handleMarkHover,
    handleMarkLeave,
    dismissTip,
    menuActive,
    overlay: (
      <>
        {overlay}
        {tipPanel}
        {chatPanel}
      </>
    ),
  }
}
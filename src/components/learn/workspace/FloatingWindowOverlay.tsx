/**
 * Shared overlay shell for the topology-style work windows (question bank / glossary):
 * the same 90vw × 85vh panel, dim mask, enter / exit motion and Esc / outside-click
 * dismissal as StructOverlay. No title bar or close button — matching the topology window;
 * the inner content owns its own header.
 */
import type { ReactNode } from 'react'
import { useDismissOn } from '../../../lib/useDismiss'

const noop = () => undefined

export interface FloatingWindowOverlayProps {
  open?: boolean
  closing?: boolean
  onClose: () => void
  /** Secondary full-viewport page inside the window (e.g. the question whiteboard). */
  expanded?: boolean
  /** Back action used for Esc (and suppressing backdrop dismissal) while expanded. */
  onBack?: () => void
  /** data attribute for tests / targeting: e.g. "question-bank" or "glossary" */
  kind: string
  children: ReactNode
}

export default function FloatingWindowOverlay({
  open = true,
  closing = false,
  onClose,
  expanded = false,
  onBack,
  kind,
  children,
}: FloatingWindowOverlayProps) {
  const dismiss = open ? (expanded && onBack ? onBack : onClose) : noop
  useDismissOn({ onClose: dismiss, mousedown: !expanded, scroll: false, resize: false })
  return (
    <div
      aria-hidden={!open}
      data-floating-window={kind}
      data-floating-window-expanded={expanded ? 'true' : undefined}
      style={!open && !closing ? { display: 'none' } : undefined}
      className={
        'topo-overlay fixed inset-0 z-[80] flex items-center justify-center ' +
        (closing ? 'moji-fade-out pointer-events-none' : open ? 'moji-fade-in' : '')
      }
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.stopPropagation()}
        className={
          (expanded
            ? 'topo-window qb-whiteboard-window relative flex h-screen w-screen overflow-hidden '
            : 'topo-window relative flex h-[85vh] w-[90vw] overflow-hidden ') +
          (closing ? 'moji-struct-out' : open ? 'moji-struct-in' : '')
        }
      >
        {children}
      </div>
    </div>
  )
}

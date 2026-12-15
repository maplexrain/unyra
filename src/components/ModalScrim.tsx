/**
 * Why this module exists: seven modal dialogs each wrote the same 'fixed full backdrop +
 * close on backdrop click + exit animation'. Two verbatim copies (ConfirmDialog and
 * UserDialog) and five same-template variants were extracted here.
 *
 * The three differences are parameters, not one-size-fits-all:
 * - z: originally z-50 / z-[60] / z-[70] three tiers, passed in at their original value,
 *   no tier moves anywhere;
 * - leaving: the four with exit animation use it to switch moji-fade-out / moji-fade-in; the
 *   other three stay on moji-fade-in;
 * - closeOnBackdrop: during export and install, backdrop clicks do not count, so a running
 *   task is not dropped halfway.
 *
 * The inner dialog panel (each one's width, shadow, role, enter/exit animation) stays at the
 * call site; this module emits only the shell.
 */
import type { ReactNode } from 'react'

interface Props {
  /** Backdrop tier: dialogs were z-50 / z-[60] / z-[70] originally, passed in as-is */
  z: 'z-50' | 'z-[60]' | 'z-[70]' | 'z-[90]'
  /** Close on backdrop (outer) click; in-panel buttons are each dialog's own business */
  onClose: () => void
  /** Exit animation playing: switch to fade-out and pass through clicks; omitted means the usual persistent moji-fade-in */
  leaving?: boolean
  /** Whether a backdrop press counts as a close request: default yes; pass false while exporting / installing */
  closeOnBackdrop?: boolean
  children: ReactNode
}

export default function ModalScrim({
  z,
  onClose,
  leaving = false,
  closeOnBackdrop = true,
  children,
}: Props) {
  return (
    <div
      className={`no-print fixed inset-0 ${z} flex items-center justify-center modal-scrim p-4 backdrop-blur-[2px] ${
        leaving ? 'moji-fade-out pointer-events-none' : 'moji-fade-in'
      }`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && closeOnBackdrop) onClose()
      }}
    >
      {children}
    </div>
  )
}

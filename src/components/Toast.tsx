export interface ToastData {
  msg: string
  key: number
  action?: { label: string; onClick: () => void }
}

interface Props {
  toast: ToastData | null
  onHide: () => void
}

export default function Toast({ toast, onHide }: Props) {
  if (!toast) return null
  /*
   * Two-layer structure: the outer layer handles only centering (left-1/2 + -translate-x-1/2),
   * the inner layer handles only the entrance animation.
   *
   * It used to be one layer: Tailwind's -translate-x-1/2 and the keyframes transform landed
   * on the same element. Tailwind v4 translate utilities write a separate `translate` property,
   * so the two combine rather than override. During the first 0.22s the bubble was pushed to -100%
   * (looking off-center-left), then snapped back to center once the transform settled. Splitting
   * onto two elements keeps the two concerns from interfering.
   */
  return (
    <div key={toast.key} className="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2">
      <div className="animate-toast-in pointer-events-auto flex items-center gap-3 rounded-lg bg-ink-strong px-4 py-2.5 text-[13px] text-paper shadow-lg">
        <span>{toast.msg}</span>
        {toast.action && (
          <button
            type="button"
            onClick={() => {
              toast.action!.onClick()
              onHide()
            }}
            className="font-medium text-[#f0b5a3] transition hover:text-[#ffd9cc]"
          >
            {toast.action.label}
          </button>
        )}
      </div>
    </div>
  )
}

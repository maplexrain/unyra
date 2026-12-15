/**
 * Toggle switch: the settings-panel kind where each row has one feature and a lever on the
 * right.
 *
 * Extracted because there are more and more of these in settings (tutoring mode, voice, auto
 * update…); writing each separately they would eventually drift apart. The whole row is a
 * button (clicking the text toggles too), not just a 12px slider.
 */

interface Props {
  on: boolean
  onChange: (next: boolean) => void
  label: string
  /** One-line description shown under the label */
  hint?: string
  /** Also shown when off (e.g. 'currently unsupported'); clicking has no effect */
  disabled?: boolean
  /** Minimal borderless mode: no outer border, radius or background color */
  bare?: boolean
}

export default function Switch({ on, onChange, label, hint, disabled, bare }: Props) {
  const isBare = bare || (!label && !hint)

  if (isBare) {
    return (
      <button
        type="button"
        role="switch"
        aria-checked={on}
        disabled={disabled}
        onClick={() => onChange(!on)}
        className={
          'inline-flex items-center border-0 rounded-none bg-transparent p-0 transition cursor-pointer ' +
          (disabled ? 'pointer-events-none opacity-50' : '')
        }
      >
        <span
          className={
            'relative h-[18px] w-8 shrink-0 rounded-full transition ' +
            (on ? 'bg-seal' : 'bg-line-strong/60')
          }
        >
          <span
            className={
              'absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow-sm transition-all ' +
              (on ? 'left-[16px]' : 'left-[2px]')
            }
          />
        </span>
      </button>
    )
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={
        'flex w-full items-start gap-3 rounded-lg border border-line bg-card px-3 py-2.5 text-left transition ' +
        (disabled ? 'pointer-events-none opacity-50' : 'hover:border-line-strong')
      }
    >
      <span className="min-w-0 flex-1">
        <span className="block text-[12.5px] text-ink-strong">{label}</span>
        {hint && <span className="mt-0.5 block text-[11px] leading-relaxed text-ink-faint">{hint}</span>}
      </span>
      <span
        className={
          'relative mt-0.5 h-[18px] w-8 shrink-0 rounded-full transition ' +
          (on ? 'bg-seal' : 'bg-line-strong/60')
        }
      >
        <span
          className={
            'absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow-sm transition-all ' +
            (on ? 'left-[16px]' : 'left-[2px]')
          }
        />
      </span>
    </button>
  )
}
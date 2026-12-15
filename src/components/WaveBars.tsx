/**
 * 'Working' wave bars: 4 vertical bars rising and falling in sequence.
 *
 * Used at the two places waiting is most visible — while the agent loop runs, and when the
 * teaching document has not landed yet and the document area is blank. Their job is not
 * decor; they reassure the user that things are not stuck, they are waiting for the AI.
 *
 * The animation lives in motion.css (.moji-wave): scaleY instead of height, so no per-frame
 * reflow. Here only the index is spread into delays to create a wave-after-wave look.
 */

/** 5 bars: few and restrained, still showing the peak push from one side to the other; more would just look like a progress bar */
const COUNT = 5

/** Phase offset between adjacent bars. The peak pushes across the row in 5 × 120ms, then the next wave (period in motion.css, same 2.1s as text highlight) */
const STEP_MS = 120

interface Props {
  /** Color follows font color (currentColor); usually only the text color is supplied here */
  className?: string
}

export default function WaveBars({ className = '' }: Props) {
  return (
    <span className={`moji-wave ${className}`} aria-hidden="true">
      {Array.from({ length: COUNT }, (_, i) => (
        <i key={i} style={{ animationDelay: `${i * STEP_MS}ms` }} />
      ))}
    </span>
  )
}

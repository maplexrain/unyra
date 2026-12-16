/**
 * Bullseye: the mark for 'learning goal' in the app (used by the top bar, goal creation page,
 * login page).
 *
 * Rather than use the icon library's Target, it is drawn here for three reasons:
 * 1. The ring uses the current stroke color with a solid center — shrunk to 14px it still reads
 *    as a 'target', not a dot;
 * 2. Four outward ticks clearly point at 'aiming at a goal', not relying on the outer ring
 *    alone to convey it;
 * 3. Stroke width matches the site-wide line weight (1.6), so it sits naturally next to
 *    adjacent text and borders.
 *
 * Size is controlled by `size`; color by the parent text color (currentColor).
 */
export default function Bullseye({ size = 16, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      className={`shrink-0 ${className}`}
      aria-hidden="true"
    >
      {/* Outer ring: target face */}
      <circle cx="12" cy="12" r="8.6" />
      {/* Middle ring: slightly thinner and lighter, forming the 'concentric' layers */}
      <circle cx="12" cy="12" r="5.1" opacity="0.72" />
      {/* Bullseye: solid dot, the most prominent spot at every size */}
      <circle cx="12" cy="12" r="1.9" fill="currentColor" stroke="none" />
      {/* Four ticks: outside the ring, not intersecting it */}
      <path d="M12 1.3v1.3M12 21.4v1.3M1.3 12h1.3M21.4 12h1.3" opacity="0.85" />
    </svg>
  )
}

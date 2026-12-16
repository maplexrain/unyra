/**
 * Learning status marker: a forked branch — two twigs side by side, splitting off from the
 * root (joined by a horizontal rounded corner), with a solid dot at each of the three ends
 * (representing nodes), i.e. the generic fork/branch marker.
 *
 * It used to be a single 7px dot: color could distinguish status, but a row of dots did not
 * read as 'a node on the learning tree'; the fork makes the 'node grows on the tree' idea
 * visible. The node dots are **hollow** (same convention as lucide's GitFork/GitBranch),
 * radius 2 to offset the light look of a hollow ring. Color is left to className
 * (fill/stroke all use currentColor); palette in mastery's STATUS_META.
 */
export default function StatusBranch({
  size = 12,
  className = '',
}: {
  size?: number
  className?: string
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
      {/* Horizontal rounded join: the two twigs form one fork (both ends tuck into the node dots, no gap) */}
      <path
        d="M4.2 5.5v1.7c0 .9.7 1.4 1.8 1.4h4c1.1 0 1.8-.5 1.8-1.4V5.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      {/* Short trunk at the root: from the fork midpoint down to the root node */}
      <path d="M8 8.6v2.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      {/* Node dots at the three ends: one on each twig, root at the bottom; hollow (stroke ring), twigs connect to the outer edge, not inside the ring */}
      <circle cx="4.2" cy="3.7" r="2" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="11.8" cy="3.7" r="2" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="8" cy="12.7" r="2" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  )
}

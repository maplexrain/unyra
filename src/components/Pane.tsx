/**
 * Why this module exists: the settings-panel scroll-shell class names (min-h-0 / flex-1 /
 * flex-col / gap-N / overflow-y-auto / px-5 py-4) were written fifteen times across ten files;
 * extracted here.
 *
 * The two differences stay as parameters, not flattened:
 * - gap: originally gap-3 / gap-4 / gap-5 tiers; pass each site's original value;
 * - text: the trailing text-[13px] text-ink was present in ten sites and absent in five; pass
 *   each site's original.
 *
 * Assembles class names only, wraps no DOM: the call site keeps its original div, and tag
 * hierarchy is unchanged from before the merge.
 */

/** Tailwind only recognizes literals present in source, so the three gap tiers are each written here, no template interpolation */
const GAP = {
  3: 'gap-3',
  4: 'gap-4',
  5: 'gap-5',
} as const

const TEXT = ' text-[13px] text-ink'

/** Panel shell class names: gap is the tier (3 / 4 / 5), text decides whether the trailing font-size / color class pair is included */
export function pane(gap: 3 | 4 | 5, text = false): string {
  return `flex min-h-0 flex-1 flex-col ${GAP[gap]} overflow-y-auto px-5 py-4${text ? TEXT : ''}`
}

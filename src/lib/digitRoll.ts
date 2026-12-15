/**
 * Pure logic for the digit-roll animation: split a changing text string (the timer in the top bar)
 * into 'digits' and compute which digits changed this round.
 *
 * Why a standalone pure module: the animation can only be viewed in a browser, but 'which digits
 * should roll' is fixed logic — pinning it down avoids an implementation that re-rolls the whole
 * string every second and looks like flickering.
 *
 * Alignment is **right to left**: the time string width changes (59:59 → 1:00:00 gains a digit on
 * the left), and with right alignment the rightmost digits stay the same digits, so only the truly
 * changed ones are counted. The returned index is also 'position from the right'; rendering matches
 * nodes by that same index.
 */

/** Digits that changed this round (from the right; 0 = the ones place). Newly added digits count as changed too */
export function changedDigits(prev: string, next: string): number[] {
  const out: number[] = []
  const n = Math.max(prev.length, next.length)
  for (let k = 0; k < n; k++) {
    if (prev[prev.length - 1 - k] !== next[next.length - 1 - k]) out.push(k)
  }
  return out
}

/** Split text into renderable digits: ordered left to right, each carrying its **from-the-right** index (the animation looks up nodes by it) */
export function digitSlots(text: string): Array<{ ch: string; fromEnd: number }> {
  return [...text].map((ch, i) => ({ ch, fromEnd: text.length - 1 - i }))
}

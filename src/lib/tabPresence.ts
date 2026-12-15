/**
 * What this file owns: the **enter/exit** of one tab in the tab bar — the newly opened one floats out,
 * the closed one folds away and fades.
 *
 * Why a separate file: both tab bars — the document area (TabBar) and the super-mentor panel
 * (AgentTabStrip) — need this, and it is purely renderer work (touches no business data); sharing one
 * copy here avoids the kind of partial fix where 'the document area animates, the mentor panel does
 * not'.
 *
 * Why a hook is necessary at all: once React unmounts a node, that DOM is gone, and the CSS exit
 * animation never gets a chance to run. So the closed tabs are **held back a moment** (leaving) and
 * really released only after the exit drawing finishes.
 *
 * Technique: **what the bar renders is the hook's own list, not the props one.** When props lose a
 * tab, that bar tab is still there (the list is held by state); the DOM node was never unmounted — the
 * next frame it gets the exit class attached, and the CSS transition's start point 'previous computed
 * value' is its current normal look. If the props list were reused directly during render, that tab
 * would vanish in the same frame and there would be no transition to fill in.
 */
import { useEffect, useRef, useState } from 'react'

/** Exit duration (ms): paired with the .moji-tab-out transition in workspace.css; change one and the other too */
export const TAB_EXIT_MS = 160

/** Each tab's current enter/exit state (order matches the bar, including the exiting ones) */
export interface TabPresence<T> {
  key: string
  item: T
  /** Already gone from the list, just not released yet */
  leaving: boolean
  /** Exit animation has started (one frame later than leaving; see the technique in the file header) */
  exiting: boolean
  /** Newly opened (the entrance animation goes to this tab only) */
  entering: boolean
}

/** Internal copy: one extra piece — 'when to release' */
interface Row<T> extends TabPresence<T> {
  deadline: number
}

/**
 * Default 'is the same key still the same item': compare reference first, then one shallow field
 * layer.
 *
 * Reference alone is not enough: the bar's tabs are a fresh array filtered upstream, and elements are
 * often `{ ...tab }`, so references change every round while the display changes nothing. Deep
 * comparison would make this a burden on the generic hook; the default shallow compare already blocks
 * this 'whole batch reshuffled' case, and callers that know their nested fields pass their own
 * comparator (TabBar's sameLearnTab).
 */
function sameShallow<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  return ka.every(
    (k) =>
      Object.prototype.hasOwnProperty.call(b, k) &&
      Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
  )
}

/**
 * Add enter/exit markers to a tab list, returning **the list to draw on the bar**.
 *
 * Pass a **stable** `keyOf` (module-level function or useCallback): it only identifies 'which tab is
 * which'; a new function every render does not error, but runs an extra comparison round for nothing.
 */
export function useTabPresence<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
  ms: number = TAB_EXIT_MS,
  /**
   * Whether two items of the same key count as 'unchanged'.
   *
   * Default shallow compare; the document-area bar's tabs get whole batches of new objects (mapped on
   * filter / derivation), so reference comparison alone treats every render as a list change and
   * setRows self-loops. The caller knows which T fields affect display and passes a content compare.
   */
  sameItem: (a: T, b: T) => boolean = sameShallow,
): Array<TabPresence<T>> {
  /** List fingerprint: tab add/remove and reorder show on it; 'mere re-render' leaves it unchanged */
  const signature = items.map(keyOf).join('\u0001')
  /** Last round's list seen (for 'changed or not'; ref read/written only in effects) */
  const seen = useRef(signature)
  /**
   * What the bar currently renders (including exiting ones).
   * The first frame lays down the props version directly: on this very first opening round nobody
   * counts as 'new', otherwise the whole tab row would float in on entering the UI.
   */
  const [rows, setRows] = useState<Array<Row<T>>>(() =>
    items.map((item) => ({ key: keyOf(item), item, leaving: false, exiting: false, entering: false, deadline: 0 })),
  )
  /**
   * Latest value of the bar copy (read in the effect; not read from state after setRows in the effect).
   *
   * Key point: the effect's deps include `items`, and the document area gives a fresh array every
   * render. If this unconditionally `setRows(...)` every round, even with the updater returning the
   * original object, it would chain 'render → effect → setRows' into a loop (React 19 passive effects
   * still schedule the next round); compare 'really changed' outside the effect first before deciding to
   * setState.
   */
  const rowsRef = useRef(rows)
  rowsRef.current = rows

  /*
   * Merge the props list into the bar copy: new ones marked entering, disappeared ones marked
   * leaving, kept ones swapped to the new object.
   *
   * `items` may be a fresh array every render (the document-area bar computes it on the spot), so this
   * runs every round; but **setRows only when sameRows judges a real change** — cannot rely on the
   * updater returning the original object, otherwise 'render → effect → setRows' still loops.
   */
  useEffect(() => {
    const cur = rowsRef.current
    /*
     * changed must be computed first: it decides two things together — entering is stripped for one
     * round, and **an exit row is added only when the list really changed**. After the exit row is
     * released by the timer, the next round's props are still the same list; adding it every round
     * would be release → add back → release, another self-driven source.
     */
    const changed = seen.current !== signature
    seen.current = signature
    const live = new Set(items.map(keyOf))
    const had = new Map(cur.map((r) => [r.key, r] as const))
    // Live ones laid out in props order (drag reorder thus still works)
    const out: Array<Row<T>> = items.map((item) => {
      const key = keyOf(item)
      const old = had.get(key)
      if (!old || old.leaving) {
        // Newly opened (or reopened mid-exit): the entrance animation starts from mount time
        return { key, item, leaving: false, exiting: false, entering: true, deadline: 0 }
      }
      /*
       * entering is stripped only the round after the list **really changed**:
       * the animation stops the moment that class is removed (animation follows the class), and re-renders
       * happen at any time.
       */
      const entering = changed ? false : old.entering
      return sameItem(old.item, item) && old.entering === entering
        ? old
        : { ...old, item, entering }
    })
    /*
     * Disappeared tabs are inserted back by their **original index**: where it vanished, neighbors
     * collapse from there. With exit and reorder at once this index is approximate — in that instant
     * the bar was reordering anyway, a one-cell offset is imperceptible.
     */
    if (changed) {
      for (const r of cur) {
        if (live.has(r.key)) continue
        const at = cur.findIndex((x) => x.key === r.key)
        const held = r.leaving
          ? r
          : { ...r, leaving: true, exiting: false, entering: false, deadline: Date.now() + ms }
        out.splice(Math.min(at, out.length), 0, held)
      }
    }
    /*
     * **If unchanged, not one setState is sent.**
     * Not 'send then return the original object' — the effect deps include a freshly built items every
     * round; as long as setRows is unconditional here, React picks up the next render, the effect runs
     * again, and it still loops.
     */
    if (sameRows(cur, out)) return
    rowsRef.current = out
    // Still functional style: while the effect is queued, the exit timer may already have changed rows; do not overwrite that update
    setRows((prev) => (sameRows(prev, out) ? prev : out))
  }, [items, keyOf, signature, ms, sameItem])

  /*
   * Advance the exiting batch: open exiting next frame (the transition start is 'last frame's normal
   * look'), and really release after the timeout. Both setStates carry the 'return original object if
   * unchanged' gate, so this does not spin itself up.
   */
  useEffect(() => {
    const leaving = rows.filter((r) => r.leaving)
    if (!leaving.length) return
    const raf = requestAnimationFrame(() =>
      setRows((cur) =>
        cur.some((r) => r.leaving && !r.exiting)
          ? cur.map((r) => (r.leaving && !r.exiting ? { ...r, exiting: true } : r))
          : cur,
      ),
    )
    const due = Math.max(...leaving.map((r) => r.deadline))
    const timer = window.setTimeout(
      () => {
        const now = Date.now()
        setRows((cur) =>
          cur.some((r) => r.leaving && r.deadline <= now)
            ? cur.filter((r) => !r.leaving || r.deadline > now)
            : cur,
        )
      },
      Math.max(0, due - Date.now()) + 40,
    )
    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(timer)
    }
  }, [rows])

  return rows
}

/** Whether two row lists are identical (field by field): if so return the original object, saving React a render round */
function sameRows<T>(a: Array<Row<T>>, b: Array<Row<T>>): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (
      x.key !== y.key ||
      x.item !== y.item ||
      x.leaving !== y.leaving ||
      x.exiting !== y.exiting ||
      x.entering !== y.entering ||
      x.deadline !== y.deadline
    ) {
      return false
    }
  }
  return true
}

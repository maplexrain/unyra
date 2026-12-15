import type { LearnStore, LearnTab } from '../../../learn/types'
import { tabTitle, tabTrail } from '../../../learn/tabs'
import { nodeById } from '../../../learn/v4/view'
import { getNode } from '../../../learn/v4/selectors'
import { nodePathOf } from '../../../learn/paths'

/**
 * Path suffixes for same-name tabs (keyed by tab id).
 *
 * Two documents can share a name: two nodes each have a wrong-answer notebook, two directories
 * each have a notes.md. The label alone cannot tell which tab was clicked, yet the name is all
 * the tab can say. The suffix is added only on a real collision, so a rare case is not pushed
 * onto every read. It says 'where it lives': node-type tabs use the node-to-target path
 * ('Limits / Squeeze Theorem'), local files use their directory.
 */
export function buildTabTrails(
  store: LearnStore,
  tabs: LearnTab[],
  examTabTitle: (examId: string, attemptId: string) => string | undefined,
): Record<string, string> {
  const names = tabs.map((t) =>
    tabTitle(
      t.ref,
      (id) => nodeById(store, id)?.title,
      examTabTitle,
      (id) => getNode(store, id)?.title ?? store.videos?.find((v) => v.id === id)?.title,
    ),
  )
  const count = new Map<string, number>()
  for (const n of names) count.set(n, (count.get(n) ?? 0) + 1)
  const out: Record<string, string> = {}
  tabs.forEach((t, i) => {
    if ((count.get(names[i]) ?? 0) < 2) return
    out[t.id] = tabTrail(
      t.ref,
      (id) => {
        const node = nodeById(store, id)
        return node ? nodePathOf(store, node.goalId, id) : ''
      },
      (gid) => store.goals.find((g) => g.id === gid)?.question ?? '',
    )
  })
  return out
}

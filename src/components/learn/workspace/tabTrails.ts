import type { LearnStore, LearnTab } from '../../../learn/types'
import { tabTitle, tabTrail } from '../../../learn/tabs'
import { nodeById } from '../../../learn/v4/view'
import { getNode } from '../../../learn/v4/selectors'
import { nodePathOf } from '../../../learn/paths'

/**
 * 同名页签的路径后缀（键 = 页签 id）。
 *
 * 两份文档可以叫同一个名字：两个节点各有一份「错题本」，两个目录各有一个 notes.md。
 * 页签上只看名字就分不清点哪个，而名字恰恰是页签唯一说得清的事。只在真有重名时给，
 * 避免把一种少见情况摊到每一次阅读上。后缀是「它住在哪儿」——节点类取节点到目标的
 * 路径（「极限/夹逼定理」），本地文件取所在目录。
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

/**
 * 「把这一页生成节点」：一枚网页页签 → 拓扑图里的一张**网页卡**（纯函数）。
 *
 * 页签右键菜单里那一项，真正落库的就这一步：建一张 `kind:'web'` 的卡
 * （url 是此刻这一页的地址，绑定后不可改），并把这枚页签接到卡上（`ref.cacheNodeId`）。
 *
 * 为什么是 `cacheNodeId` 而不是 `fileNodeId`：见 learn/types 的 web 分支。一句话——
 * `fileNodeId` 会改掉页签身份（tabKey 从 `w:<key>` 变成 `w:fn:<id>`），等于把用户正看着的
 * 这枚页签换成另一枚：webMeta、保活名额、agent 侧的登记全对不上号。这里要的只是
 * 「顺手把内容也写进这张卡」，所以另开一个不进身份的字段。
 *
 * 已经是节点的那一页（`fileNodeId` 或 `cacheNodeId` 指着的卡还在）就不再建第二张：
 * 同一次右键点两下，不该在拓扑图里长出两张一样的卡。
 */
import type { LearnStore, LearnTab } from '../types'
import { patchTab } from '../groups'
import { createNodeInStore } from '../v4/storeOps'

/** 网页页签的 ref（本文件只认这一支） */
type WebTabRef = Extract<LearnTab['ref'], { kind: 'web' }>

export interface WebNodeRequest {
  /** 右键点的那枚页签 */
  tab: { id: string; ref: WebTabRef }
  /** 卡的名字（页面真标题优先，取不到才用域名，由调用方算好） */
  title: string
  /** 建卡时刻（测试可注入） */
  now?: number
}

export type WebNodeResult =
  | { ok: true; store: LearnStore; nodeId: string; goalId: string; created: boolean }
  | { ok: false; error: string }

/** 网页页签能不能落成节点：要有地址、要有归属的目标 */
export function makeWebNode(store: LearnStore, { tab, title, now }: WebNodeRequest): WebNodeResult {
  /*
   * 用 store 里**此刻**的那份 ref，而不是调用方手里的快照：连点两次（或菜单还开着时
   * store 已经更新）那次快照里没有 cacheNodeId，照着它判会再建一张一模一样的卡。
   */
  const stored = store.docArea.groups.flatMap((g) => g.tabs).find((t) => t.id === tab.id)
  const ref = stored?.ref.kind === 'web' ? stored.ref : tab.ref
  if (!ref.url.trim()) return { ok: false, error: '这个页签还没有打开网页' }

  // 已经有卡了：直接复用（顺手把页签接上去，以后加载成功就会刷新这张卡的缓存）
  const boundId = ref.fileNodeId ?? ref.cacheNodeId
  const bound = boundId ? store.nodes[boundId] : undefined
  if (bound && bound.kind === 'web' && boundId) {
    if (!ref.cacheNodeId) {
      const docArea = patchTab(store.docArea, tab.id, {
        ref: { ...ref, goalId: bound.goalId, cacheNodeId: boundId },
      })
      return { ok: true, store: { ...store, docArea }, nodeId: boundId, goalId: bound.goalId, created: false }
    }
    return { ok: true, store, nodeId: boundId, goalId: bound.goalId, created: false }
  }

  const goalId = ref.goalId ?? store.activeGoalId
  if (!goalId) return { ok: false, error: '先建一个学习目标，才有节点宇宙可看' }
  const goal = store.goals.find((g) => g.id === goalId)
  if (!goal) return { ok: false, error: '这个页签所属的目标已经不在了' }

  const input = {
    kind: 'web' as const,
    goalId,
    title: title.trim() || ref.url,
    // 挂在目标根节点下：新卡因此有树上的位置，画布的自动排列能给它找一块空地
    ...(goal.rootNodeId ? { parentId: goal.rootNodeId } : {}),
    ...(now ? { createdAt: now, updatedAt: now } : {}),
    data: { url: ref.url.trim() },
  }
  /*
   * 挂不上根节点就退一步建张游离卡：根节点可能不是文档（顶不住 web 这个子类）。
   * 游离卡照样画在拓扑图上（见 structureView 的「没连进树的」补铺），只是没有上下位关系——
   * 总比「右键了却没反应」好，用户要连线随时能自己拖。
   */
  let made = createNodeInStore(store, input)
  if (!made.ok && input.parentId) {
    const { parentId: _drop, ...detached } = input
    made = createNodeInStore(store, detached)
  }
  if (!made.ok) return { ok: false, error: made.error }

  const docArea = patchTab(made.store.docArea, tab.id, {
    ref: { ...ref, goalId, cacheNodeId: made.node.id },
  })
  return { ok: true, store: { ...made.store, docArea }, nodeId: made.node.id, goalId, created: true }
}

/** 这个文件负责：读盘——把 state.json 里的那一份（新版或旧版）认回 DocWorkspace */

import type { DocView, LearnTab } from '../types'
import type { TabOwners } from './goals'
import { FIRST_GROUP, emptyDocs } from './layout'
import type { DocGroup, DocWorkspace } from './types'

/* ---------- 读盘：把 state.json 里的那一份认回来 ---------- */

/**
 * 归一化文档区状态。
 *
 * 两种输入都要认：新版（docs 里有 layout / groups / focus）与旧版（顶层的 tabs + activeTab）。
 * 旧版一律折成**单组**——那正是它本来的样子，升级之后用户看到的还是同一排页签。
 *
 * tabOf 由 store 传进来负责校验单个页签（节点还在不在、笔记还在不在），这里只管结构：
 * 认不出的组、重复的页签、坏掉的树一律丢掉，坏数据不该让整个文档区打不开。
 *
 * remapId（可选）：**旧页签 id → 新页签 id** 的迁移桥。页签 id 的口径变过（对偶页签时代
 * 视图后缀拼在 id 里，合并成单页签后没有了），存盘的激活指针还是老 id——映射认得出就
 * 落到同一份文档的新页签上，认不出才退「最后一个」，别让升级把用户读到一半的那页换掉。
 *
 * 目标页签归属（tabOwners）只认形状（键是字符串、值是字符串数组），
 * 「页签还在不在」「该补到哪个目标名下」由 store 那边过手（见 groups/goals 的 reconcileOwners）——
 * 那一层才知道每个节点属于哪个目标。
 */
export function normalizeDocs(
  raw: unknown,
  legacy: { tabs?: unknown; activeTab?: unknown },
  tabOf: (raw: unknown) => LearnTab | null,
  remapId?: (legacyId: string) => string | undefined,
): DocWorkspace {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
  if (!r || !Array.isArray(r.groups)) return legacyDocs(legacy, tabOf, remapId)
  const groups: DocGroup[] = []
  const seen = new Set<string>()
  for (const item of r.groups) {
    if (!item || typeof item !== 'object') continue
    const g = item as Record<string, unknown>
    const id = typeof g.id === 'string' && g.id ? g.id : ''
    if (!id || groups.some((x) => x.id === id)) continue
    const tabs: LearnTab[] = []
    /** 被合并掉的那几枚页签的视图（按新 id 记）：激活指针落到哪枚，就用它当时停的视图 */
    const droppedViews = new Map<string, DocView>()
    for (const rawTab of Array.isArray(g.tabs) ? g.tabs : []) {
      const t = tabOf(rawTab)
      // 同一个页签只认第一次出现：手改出来的重复（以及合并后撞成一枚的对偶页签）只会有一份
      if (!t) continue
      if (seen.has(t.id)) {
        if (t.view) droppedViews.set(t.id, t.view)
        continue
      }
      seen.add(t.id)
      tabs.push(t)
    }
    const active = settleActive(g.active, tabs, remapId)
    const droppedView = active ? droppedViews.get(active) : undefined
    groups.push({
      id,
      // 用户停下的那枚对偶页签被合并掉了，就让它停过的模式活下来（升级后还在读那页）
      tabs:
        droppedView !== undefined
          ? tabs.map((t) => (t.id === active ? { ...t, view: droppedView } : t))
          : tabs,
      active,
    })
  }
  if (!groups.length) return emptyDocs()
  // 所有格子的页签都认不出：当作空库，给一枚保底空白页签，别让文档区空着
  if (!groups.some((g) => g.tabs.length > 0)) return emptyDocs()
  const knownFocus = typeof r.focus === 'string' ? r.focus : null
  // 分屏已下线：旧存档里的多格布局一律合并回单组，页签一个都不丢；
  // 激活项优先保留旧焦点格里正在看的那枚，再退回第一格。
  const focused = groups.find((g) => g.id === knownFocus)
  const mergedTabs = groups.flatMap((g) => g.tabs)
  const active =
    (focused?.active && mergedTabs.some((t) => t.id === focused.active) ? focused.active : null) ??
    (groups[0].active && mergedTabs.some((t) => t.id === groups[0].active) ? groups[0].active : null) ??
    mergedTabs[mergedTabs.length - 1]?.id ??
    null
  const merged: DocGroup = { id: groups[0].id, tabs: mergedTabs, active }
  const owners = normalizeOwners(r.tabOwners)
  return {
    layout: { kind: 'group', group: merged.id },
    groups: [merged],
    focus: merged.id,
    ...(owners ? { tabOwners: owners } : {}),
  }
}

/**
 * 归属表的形状校验：键与值都必须是字符串（值去重、空串丢掉）。
 *
 * 只做形状——「这个页签还在不在」「它该归哪个目标」都不是这一层能判的（它不认识 store），
 * 由 groups/goals 的 reconcileOwners 在读盘之后补。认不出形状时整个字段丢掉：
 * 宁可当它没有（下次 reconcile 会按页签现算补一份正确的），也不要留半张错表。
 */
function normalizeOwners(raw: unknown): TabOwners | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const out: TabOwners = {}
  for (const [owner, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(value)) continue
    const ids: string[] = []
    for (const id of value) {
      if (typeof id !== 'string' || !id || ids.includes(id)) continue
      ids.push(id)
    }
    if (ids.length > 0) out[owner] = ids
  }
  return Object.keys(out).length > 0 ? out : null
}

/**
 * 归属表已覆盖所有仍存活的页签；旧存档里的 `parkedTabs` 是历史页签组缓存，
 * 新版本不再读取，也不会写回——组关掉就是关掉，下次打开按需重新加载。
 */

function legacyDocs(
  legacy: { tabs?: unknown; activeTab?: unknown },
  tabOf: (raw: unknown) => LearnTab | null,
  remapId?: (legacyId: string) => string | undefined,
): DocWorkspace {
  const tabs: LearnTab[] = []
  const seen = new Set<string>()
  for (const item of Array.isArray(legacy.tabs) ? legacy.tabs : []) {
    const t = tabOf(item)
    if (!t || seen.has(t.id)) continue
    seen.add(t.id)
    tabs.push(t)
  }
  return {
    layout: { kind: 'group', group: FIRST_GROUP },
    groups: [{ id: FIRST_GROUP, tabs, active: settleActive(legacy.activeTab, tabs, remapId) }],
    focus: FIRST_GROUP,
  }
}

/** 激活指针落点：认得现页签就原样；只认得旧 id 就走迁移桥；都不行退最后一个 */
function settleActive(
  rawActive: unknown,
  tabs: LearnTab[],
  remapId?: (legacyId: string) => string | undefined,
): string | null {
  if (typeof rawActive !== 'string' || !rawActive) return tabs[tabs.length - 1]?.id ?? null
  if (tabs.some((t) => t.id === rawActive)) return rawActive
  const mapped = remapId?.(rawActive)
  if (mapped && tabs.some((t) => t.id === mapped)) return mapped
  return tabs[tabs.length - 1]?.id ?? null
}

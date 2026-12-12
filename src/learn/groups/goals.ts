/**
 * 本文件负责：**目标页签归属**——哪些页签属于哪个目标（或属于「公共」）。
 *
 * 由来：从前点资源管理器里的目标节点，打开的是那个节点的教学文档；页面上的页签栏是
 * 一条扁平的列表，谁开的都在同一条里。现在改成「打开一个目标 = 切到它的页签组」：
 * 属于这个目标（**任意层级**的节点）的页签都记在它名下，切目标只是换一套看得到的页签，
 * 公共页签（设置、超级导师设置、外部文件……）则一直留在栏上。
 *
 * 为什么归属单独记一张表，而不是长在 DocGroup 上：分组是**排版**（哪一格、怎么摆），
 * 归属是**内容**（这份文档在为哪个目标服务）。两者会交叉——用户可以把某个目标的文档
 * 拖到另一格里，那一格照样可能混着两三个目标的页签。把归属挂在格子上，
 * 拖一下页签就要顺手搬家，错一次就是「文档跑到别的目标底下去了」。
 *
 * 归属的键是**目标 id**（不为 null 的目标归入 `PUBLIC`）：这样「切到某个目标只看它的页签」
 * 只是一次过滤。全是纯函数，能被单元测试钉住（见 tests/goalTabs.test.ts）。
 */

import type { LearnTab, TabRef } from '../types'
import { KNOWLEDGE_TAB_ID, SETTINGS_TAB_ID } from '../tabs'
import type { DocWorkspace } from './types'

/** 不属于任何目标的页签（设置 / 用量 / 网页 / 本地文件……）都记在这个键下 */
export const PUBLIC_OWNER = ''

/** 「目标 → 它名下的页签 id」；键 `PUBLIC_OWNER` = 公共页签 */
export type TabOwners = Record<string, string[]>

/**
 * 一枚页签属于哪个目标。
 *
 * 判据是页签**指向的节点**所属的目标——这正是需求原文里「所有当前目标下任何层级的文档
 * 文件打开都会被 tab 组记录」：教学文档、笔记、超级文档、试卷副本，只要那个节点在目标
 * 的树里，它们就都算这个目标的。
 *
 * 大纲页按节点算同一条规矩：`{kind:'outline', nodeId}` 的 nodeId 就是目标根节点，
 * 于是「Java入门大纲」自然归 Java入门。将来一个目标只显示一个大纲（见侧栏那条重构），
 * 这条判据不用改。
 *
 * 无处可归的（设置、用量、网页、本地文件、守卫上下文、专注报告、新建目标页）
 * 一律归 `PUBLIC_OWNER`——它们不属于任何目标，切目标时应该一直看得见。
 */
export function refOwner(ref: TabRef, goalOfNode: (nodeId: string) => string | null): string {
  switch (ref.kind) {
    case 'teach':
    case 'note':
    case 'super':
    case 'exam':
    case 'ws':
      return goalOfNode(ref.nodeId) ?? PUBLIC_OWNER
    case 'outline':
      return (ref as { goalId?: string }).goalId ?? goalOfNode(ref.nodeId) ?? ref.nodeId ?? PUBLIC_OWNER
    // 大纲导读跟着大纲走（2026-11-14 修：旧口径落 default 成公共页签——「关闭目标
    // 页签组」时导读孤零零挂着不跟组关）。游离大纲自带 goalId（没挂目标的兜回公共）；
    // 附身大纲的 outlineId 是宿主文档（节点）id，按节点的目标归组
    case 'guide':
      return ref.goalId || goalOfNode(ref.nodeId) || PUBLIC_OWNER
    // 记忆页签本身就是「一枚目标一份」的（见 tabs 的 `m:` + goalId），归属直接照抄
    case 'mind':
      return ref.goalId
    case 'agentTeam':
      return ref.goalId ?? PUBLIC_OWNER
    // 绑定到目标的视频页签（视频节点建立的绑定，ref.goalId 在打开时解析写入）：
    // 跟着那个目标的组走——切走收起、锚大纲关闭时整组（含它）一起关闭。
    // 没绑定的视频是公共页签（不挂任何目标）
    case 'video':
    case 'web':
      return ref.goalId ?? PUBLIC_OWNER
    default:
      return PUBLIC_OWNER
  }
}

/**
 * 当前该显示哪些页签。
 *
 * 规则：**公共页签 + 当前目标的页签**。没有活动目标（一个目标都没有 / 目标库清空）时
 * 只剩公共页签——这与「打开应用先看到设置页或新建目标页」是一致的。
 *
 * 传进来的 `tabs` 已经是**布局顺序**的（见 allTabs），过滤只保证顺序不乱、不重排。
 * 归属表里没有登记的页签按当前目标算：这样加一个新的页签类型而忘了登记时，
 * 它也不会在栏上凭空消失（宁可多显示一枚，也不能让用户以为文档丢了）。
 *
 * `pinned` 是**分屏保底**：每一格正在看的那一片（见 activeIdsOf）一律留下，
 * 哪怕它属于另一个目标。左右两半各看一个目标是分屏的常态，而「正文在眼前、
 * 它的页签却不在栏上」是最难解释的一种状态——用户会以为那份文档丢了，
 * 更别提它还无从点回去。留下的这些按 focusTabsInGroup 排在当前目标那一批之后。
 */
export function visibleTabs(
  tabs: readonly LearnTab[],
  owners: TabOwners | undefined,
  goalId: string | null,
  pinned?: ReadonlySet<string>,
): LearnTab[] {
  if (!owners) return [...tabs]
  const gid = goalId ?? PUBLIC_OWNER
  // 切换tab组不再过滤保留非目标相关的tab：只展示属于当前目标页签组的页签；
  // 但设置页是全局常驻页，单独在下面放行（否则切到目标页签时它会被过滤成「自动关闭」）。
  const wanted = new Set(owners[gid] ?? [])
  const out: LearnTab[] = []
  for (const tab of tabs) {
    // 设置页是全局常驻页：归属表即使脏了也不能把它藏起来
    if (tab.ref.kind === 'settings') {
      out.push(tab)
      continue
    }
    // 公共页签恒在（用户 2026-12-02 报的「切换页签时某些页签自动关闭」就是这一条）：
    // 插件页、单智能体设置页、没有目标归属的网页 / 视频 / 游离笔记，归属表登记在
    // PUBLIC_OWNER 名下——它们跟人走、不跟目标走。原先只有设置页被单独放行，于是
    // 只要打开着一个目标，这批页签就整片从栏上消失；页签实体还在 groups 里，
    // 用户看到的却是「它自己关了」。
    if (knownOwner(owners, tab.id) === PUBLIC_OWNER) {
      out.push(tab)
      continue
    }
    // 某一格正在看它：不看归属（理由见上面的 pinned 说明）
    if (pinned?.has(tab.id)) {
      out.push(tab)
      continue
    }
    // 没登记过：算它属于当前目标（宁可多显示一枚，也不能让用户以为文档丢了）
    if (knownOwner(owners, tab.id) === null) {
      out.push(tab)
      continue
    }
    if (wanted.has(tab.id)) out.push(tab)
  }
  return out
}

/** 这个页签当前记在哪个目标名下；没登记过返回 null */
function knownOwner(owners: TabOwners, tabId: string): string | null {
  return ownerOfTab(owners, tabId)
}

/**
 * 这个页签此刻记在哪个目标名下；没登记过返回 null。
 *
 * 显示层对没登记过的页签按当前目标兜底显示（见 visibleTabs），落点挑选沿用同一条
 * 兜底——所以判据读的是**归属表**而不是 refOwner 现算：表是显示过滤的唯一依据，
 * 落点跟着表走才不会「落点算看得见、栏上却不画它」。
 */
export function ownerOfTab(owners: TabOwners | undefined, tabId: string): string | null {
  for (const [owner, ids] of Object.entries(owners ?? {})) if (ids.includes(tabId)) return owner
  return null
}

/**
 * 这枚页签此刻是否在为「当前这个目标」服务（refOwner 的判据 + 与当前目标对上号）。
 *
 * 关页签落点的**跟随门禁**（见 useDocSaveFlow 的 applyClose）：落点是本目标的页签，
 * 当前节点/会话才跟着它走；公共页签不跟（既有口径——「从知识点切到磁盘文件」，
 * 回来该还在原知识点），**别目标的页签更不能跟**——跟过去就会把 activeGoalId 翻走，
 * 整栏页签当场换成另一套，看起来像「全组被关掉」。
 */
export function servesGoal(
  ref: TabRef,
  goalOfNode: (nodeId: string) => string | null,
  goalId: string | null,
): boolean {
  return goalId !== null && refOwner(ref, goalOfNode) === goalId
}

/** 某个目标名下的页签 id 列表（没登记过就是空的） */
export function tabsOf(owners: TabOwners | undefined, goalId: string): string[] {
  return owners?.[goalId] ?? []
}

/**
 * 这枚页签此刻在栏上是否属于「当前目标 + 公共」这一套。
 *
 * **入参必须是 `reconcileOwners` 补全后的表**（渲染层就是这么拿的）。补全之后每枚
 * 页签都有归属：没登记的页签按 `refOwner` 归到它真正的目标，别的目标的会被栏藏起来。
 * 所以这里遇到「表里查不到」不能退回「看得见」——那正是「关掉当前页签，落点却
 * 落到一枚栏上看不见的页签，正文当场换成它」的来源。没有归属表（旧存档）时整张表
 * 都不存在，此时才退回「全部可见」，与 visibleTabs 的 `if (!owners)` 对齐。
 */
export function isTabVisibleForGoal(
  owners: TabOwners | undefined,
  tabId: string,
  goalId: string | null,
): boolean {
  if (!owners) return true
  const gid = goalId ?? PUBLIC_OWNER
  const owner = ownerOfTab(owners, tabId)
  return owner === gid || owner === PUBLIC_OWNER
}

/**
 * 把一枚页签登记到某个目标名下（已登记在别处则先摘掉——一个页签只属于一个目标）。
 *
 * 顺序语义：新登记的**排在末尾**。新打开的页签永远在末尾，保持与打开时间一致。
 */
export function claimTab(owners: TabOwners | undefined, owner: string, tabId: string): TabOwners {
  // 设置页与知识库是全局常驻应用页（恒固定、切目标不消失），归属永远是公共，不受调用点传入的 owner 影响
  const effective = tabId === SETTINGS_TAB_ID || tabId === KNOWLEDGE_TAB_ID ? PUBLIC_OWNER : owner
  const base = dropTab(owners, tabId)
  const list = base[effective] ?? []
  if (list.includes(tabId)) return base
  return { ...base, [effective]: [...list, tabId] }
}

/** 把一个页签从归属表里摘掉（关闭页签、或它转投别处时） */
export function dropTab(owners: TabOwners | undefined, tabId: string): TabOwners {
  if (!owners) return {}
  const out: TabOwners = {}
  for (const [owner, ids] of Object.entries(owners)) {
    const rest = ids.filter((id) => id !== tabId)
    if (rest.length > 0) out[owner] = rest
  }
  return out
}

/** 批量摘掉（关掉一整组页签时） */
export function dropTabs(owners: TabOwners | undefined, tabIds: readonly string[]): TabOwners {
  const gone = new Set(tabIds)
  let out = owners ?? {}
  for (const id of gone) out = dropTab(out, id)
  return out
}

/**
 * 把归属表里**已经不存在的页签**收掉，并给**没登记过**的页签补上归属。
 *
 * 两件事都要做，而且方向相反：
 * - 收旧的：页签被关掉之后那一行还留着，切到那个目标会看到一串空 id（无害但会越长越脏）；
 * - 补新的：旧 state.json 里根本没有这张表（第一次升级到这一版），
 *   若不补，所有页签都会被判成「没登记过 → 属于当前目标」，
 *   切一次目标就会看到它们集体消失，再切回来又出现——比不升级更吓人。
 *
 * 补的时候用 `refOwner` 现算（页签自己带着 nodeId，判据是确定的），
 * 于是「升级即正确」：旧用户打开应用，页签的归属已经按当前目标分好了。
 */
export function reconcileOwners(
  owners: TabOwners | undefined,
  tabs: readonly LearnTab[],
  goalOfNode: (nodeId: string) => string | null,
  activeGoalId?: string | null,
): TabOwners {
  const live = new Set(tabs.map((t) => t.id))
  const tabById = new Map(tabs.map((t) => [t.id, t] as const))
  const out: TabOwners = {}
  const seen = new Set<string>()
  /** 归属被修正过的（返回 desired owner）：登记与推导不一致时以推导为准 */
  let changed = false
  for (const [owner, ids] of Object.entries(owners ?? {})) {
    const kept: string[] = []
    for (const id of ids) {
      // 已经不存在的摘掉；同一枚被重复登记在多个目标下的，只认第一条
      if (!live.has(id) || seen.has(id)) continue
      seen.add(id)
      // 大纲导读的归属是 ref 的**纯函数**（旧版本曾把附身导读错记成公共页签，组关
      // 了它还孤零零挂着）——登记与推导不一致时以推导为准重登记，存量页签升级即正确。
      // 设置页与知识库则反过来：它们必须恒为公共，历史版本曾被错记在当前目标名下，一并纠正。
      const ref = tabById.get(id)?.ref
      if (ref?.kind === 'guide' || ref?.kind === 'settings' || ref?.kind === 'knowledge') {
        const desired =
          ref.kind === 'settings' || ref.kind === 'knowledge' ? PUBLIC_OWNER : refOwner(ref, goalOfNode)
        if (desired !== owner) {
          out[desired] = [...(out[desired] ?? []), id]
          changed = true
          continue
        }
      }
      kept.push(id)
    }
    if (kept.length > 0) out[owner] = kept
  }
  // 没登记过的补上：按页签**出现顺序**追加，优先归入特定目标或当前激活目标
  for (const tab of tabs) {
    if (seen.has(tab.id)) continue
    const derived = refOwner(tab.ref, goalOfNode)
    // 设置页与知识库恒为公共；其余无归属页签才跟着当前目标走（否则切目标就看不见了）
    const owner =
      tab.ref.kind === 'settings' || tab.ref.kind === 'knowledge'
        ? PUBLIC_OWNER
        : derived !== PUBLIC_OWNER
          ? derived
          : activeGoalId || PUBLIC_OWNER
    out[owner] = [...(out[owner] ?? []), tab.id]
    seen.add(tab.id)
    changed = true
  }
  return changed || Object.keys(out).length !== Object.keys(owners ?? {}).length ? out : (owners ?? {})
}

/**
 * 把一组页签排成「属于当前目标的在前、公共的在后」。
 *
 * 需求原文的顺序是这么来的：`Java入门大纲 设置 超级导师设置 外部文件.txt`——
 * 目标自己的页签顶在前面（一眼看到「我在学什么」），公共的（设置、外部文件）
 * 跟在后面保持它们原来的相对顺序。同一段之内照 `preferred` 给的先后排
 * （preferred 就是原本的页签栏顺序），于是打开新文档只是往前面那一段里插一枚，
 * 不动的页签不会跳位。
 *
 * 分屏保底带进来的那些（属于别的目标、但某一格正在看，见 visibleTabs 的 pinned）
 * 落在后面那一段：它们不是「我在学什么」，是「另一半还开着什么」。
 */
export function focusTabsInGroup(
  tabs: readonly LearnTab[],
  owners: TabOwners | undefined,
  goalId: string | null,
): LearnTab[] {
  if (!owners) return [...tabs]
  const mine = new Set(owners[goalId ?? PUBLIC_OWNER] ?? [])
  const own: LearnTab[] = []
  const rest: LearnTab[] = []
  for (const tab of tabs) {
    if (knownOwner(owners, tab.id) === null || mine.has(tab.id)) own.push(tab)
    else rest.push(tab)
  }
  return [...own, ...rest]
}

/**
 * 智能体页签自带的那个目标（`agentTeam` / `mind`）。
 *
 * 只有这两种页签「页签本身就是某个目标的智能体入口」：页面里显示哪一段会话
 * 完全由它绑定的目标决定（见 AgentTeamPage → AgentSlot 的 tabGoalId）；
 * 其余页签（教学文档、笔记、网页……）与目标的关系是「节点属于哪个目标」，不是入口。
 */
export function agentPageGoalOf(ref: TabRef | null | undefined): string | null {
  if (!ref) return null
  if (ref.kind === 'agentTeam' || ref.kind === 'mind') return ref.goalId ?? null
  return null
}

/**
 * 眼前这一屏若是**智能体页**，它绑定的目标（否则 null）。
 *
 * 为什么要单列一个「读」口径：智能体页里的会话按页签绑定的目标分桶（AgentTeamPage →
 * AgentSlot 的 tabGoalId），而资源管理器、顶栏、页签栏原来只读 `store.activeGoalId`。
 * 写入口（打开 / 激活 / 关闭落点）已经在 goalToFollow 里对齐，这里再补一层**读时兜底**：
 * 万一某条旧路径或存档把 activeGoalId 写歪了，界面上也不会出现「页面在聊 a、
 * 资源管理器却亮着 b」——两边都认眼前这枚智能体页。
 */
export function goalOfAgentPageInView(docs: DocWorkspace | undefined | null): string | null {
  if (!docs) return null
  const group = docs.groups.find((g) => g.id === docs.focus) ?? docs.groups[0]
  if (!group) return null
  const tab = group.tabs.find((t) => t.id === group.active)
  return agentPageGoalOf(tab?.ref)
}

/**
 * 落点 / 激活一枚页签时，`activeGoalId` 该跟着切到哪个目标（不必切就返回 null）。
 *
 * 由来（状态分叉 bug）：两个目标 a、b，人在 b；点交付打开 a 的一份文档，文档区那格
 * 关掉后落点正好停在 **a 的智能体页签**上。落点逻辑原先只认「节点类页签」——
 * 智能体页签没有 nodeId，于是 `activeGoalId` 原样留在 b。结果同一次落点写下了两套
 * 「当前目标」：智能体面板按页签绑的 a 分桶会话，资源管理器、顶栏、页签栏按
 * `store.activeGoalId` 说 b —— 页面上在聊 a、资源管理器上却亮着 b。
 *
 * 判据只有一条：落点既然是眼前这一屏，它绑定的目标就是当前目标。
 * 反过来只在**智能体类页签**上生效——别的目标的节点页签不跟（既有口径，见 servesGoal），
 * 跟过去会把整栏页签换成另一套，看起来像「全组被关掉」。
 */
export function goalToFollow(ref: TabRef | null | undefined, activeGoalId: string | null): string | null {
  const goalId = agentPageGoalOf(ref)
  return goalId && goalId !== activeGoalId ? goalId : null
}

/**
 * 工作区上带着归属表的新一份（不可变更新，`DocWorkspace.tabOwners` 是可选字段）。
 * 空表时不挂这个字段（不给 state.json 留一个空壳）。
 */
export function withOwners(docs: DocWorkspace, owners: TabOwners | undefined): DocWorkspace {
  if (!owners || Object.keys(owners).length === 0) {
    if (docs.tabOwners === undefined) return docs
    const { tabOwners: _drop, ...rest } = docs
    return rest
  }
  return { ...docs, tabOwners: owners }
}

/**
 * 目标名下**还开着**的页签（关闭整组时收拢用）。
 *
 * 判据与 refOwner 同源：登记在本目标名下的照表收，没登记过但按页签现算得出是它的
 * 也收（某个入口绕过了 claimTab 时，卸载不该把它漏在格子里）。
 * 传进来的 `tabs` 已是布局顺序（见 allTabs），收出来的顺序就是它。
 */
export function goalTabsOf(
  owners: TabOwners | undefined,
  tabs: readonly LearnTab[],
  goalOfNode: (nodeId: string) => string | null,
  goalId: string,
): LearnTab[] {
  const out: LearnTab[] = []
  for (const tab of tabs) {
    const known = ownerOfTab(owners, tab.id)
    if (known === goalId || (known === null && refOwner(tab.ref, goalOfNode) === goalId)) out.push(tab)
  }
  return out
}

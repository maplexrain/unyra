/**
 * 应用路径名册（`api.pathlist()` 的事实来源）。
 *
 * 一张静态名册 + 一堆**惰性**取值函数：注册的是「名称 + 一个返回路径的函数」，函数在
 * **调用 pathlist 的那一刻**才算，所以切目标、换会话、换 agent 之后拿到的永远是新的。
 * 每个 resolver 只从 `PathListContext` 里取料——上下文由宿主每轮现填（用户根、当前目标 id、
 * 当前 agent id），名册这边不 import 任何 store，保持纯计算。
 *
 * 返回结构为了省 token 做了前缀折叠：所有绝对路径的公共前缀只写一次（`prefix`），
 * items 里的 `path` 是相对该前缀的余段（可能为空串），`prefix + '/' + path` 才是绝对路径。
 */

import { agentDirOf, agentSkillsDirOf } from '../agentPaths'

/** 名册取值的全部料：由宿主按当前轮现算填进来（没有的填 null） */
export interface PathListContext {
  /** 用户数据目录的绝对路径（`users/{uid}`），cartesian 拼装都在它下面 */
  userRoot: string | null
  /** unyra 数据根（`storageRoot()`），跨用户看盘用 */
  storageRoot: string | null
  /** 当前目标 id */
  goalId: string | null
  /** 当前 agent 实体 id（内置角色 = 角色 id，外部 / 自由对话 = 实体 id） */
  agentId: string | null
}

export type PathResolver = (ctx: PathListContext) => string | null

export interface PathEntry {
  name: string
  /** 惰性取值：调用时才现算，注册之后不会冻结 */
  at: PathResolver
}

export interface PathListItem {
  name: string
  /** 相对 `prefix` 的余段；空串表示就是 prefix 本身 */
  path: string
}

export interface PathListResult {
  ok: boolean
  prefix?: string
  items?: PathListItem[]
  error?: string
}

const entries: PathEntry[] = []

/** 拼绝对路径：'/' 分隔、吃掉多余斜杠；任一段为空则原样返回。 */
function joinAbs(...parts: Array<string | null | undefined>): string | null {
  const segs = parts.map((p) => (p ?? '').trim()).filter(Boolean)
  if (!segs.length) return null
  return segs
    .map((s, i) =>
      i === 0 ? s.replace(/\\/g, '/').replace(/\/+$/g, '') : s.replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''),
    )
    .join('/')
}

/**
 * 注册（或按名替换）一条路径项。名册是**幂等**的：同名重复注册只更新取值函数，
 * 顺序保持首次注册的位次——宿主模块重复加载不会把清单越堆越长。
 */
export function registerPath(name: string, at: PathResolver): void {
  const trimmed = name.trim()
  if (!trimmed) return
  const hit = entries.find((e) => e.name === trimmed)
  if (hit) {
    hit.at = at
    return
  }
  entries.push({ name: trimmed, at })
}

/** 名册快照（只读，调试与测试用） */
export function registeredPaths(): Array<{ name: string; at: PathResolver }> {
  return entries.map((e) => ({ name: e.name, at: e.at }))
}

/** 把所有绝对路径折成「一个公共前缀 + 一堆余段」。没有任何可用项时 prefix 为空串。 */
function compress(abs: Array<{ name: string; at: string }>): PathListResult {
  if (!abs.length) return { ok: false, error: '当前还没有可用的应用路径（宿主没填上下文）' }
  const split = abs.map((x) => ({ name: x.name, segs: x.at.replace(/\\/g, '/').split('/').filter(Boolean) }))
  const first = split[0].segs
  let common = first.length
  for (const item of split.slice(1)) {
    let n = 0
    while (n < common && n < item.segs.length && item.segs[n] === first[n]) n += 1
    common = n
  }
  // 盘符段（`C:`）也算法一段；全同前缀整条都吃掉也合理——那样余段就是空串
  const prefix = first.slice(0, common).join('/')
  const items = split.map((x) => ({ name: x.name, path: x.segs.slice(common).join('/') }))
  return { ok: true, prefix, items }
}

/** 现算整份清单：逐个调 resolver（这一步才是「动态」发生的地方），再折前缀。 */
export function pathListOf(ctx: PathListContext): PathListResult {
  const abs: Array<{ name: string; at: string }> = []
  for (const e of entries) {
    let raw: string | null = null
    try {
      raw = e.at(ctx)
    } catch {
      raw = null
    }
    const v = (raw ?? '').trim()
    if (v) abs.push({ name: e.name, at: v })
  }
  return compress(abs)
}

/* ---------- 内置名册：应用固有路径，全部惰性 ---------- */

// 用户目录：一切相对路径的根
registerPath('user', (c) => c.userRoot)
// 数据根（跨用户看盘；一般是用户目录往上两级）
registerPath('root', (c) => c.storageRoot)
// 目标目录：所有目标（含其节点与工作区）的父目录
registerPath('goals', (c) => (c.userRoot ? joinAbs(c.userRoot, 'goals') : null))
// 当前目标目录
registerPath('goal', (c) => (c.goalId ? joinAbs(c.userRoot, 'goals', c.goalId) : null))
// 当前目标的工作区父目录（每个节点一个 `workspaces/{nodeId}/`）
registerPath('workspace', (c) => (c.goalId ? joinAbs(c.userRoot, 'goals', c.goalId, 'workspaces') : null))
// 当前 agent 的目录（agent.json / prompts / assets / skills 都在它下面）
registerPath('agent', (c) => (c.agentId ? joinAbs(c.userRoot, agentDirOf(c.agentId)) : null))
// 当前 agent 的 skills 目录（外部 skill 的落点）
registerPath('skills', (c) => (c.agentId ? joinAbs(c.userRoot, agentSkillsDirOf(c.agentId)) : null))

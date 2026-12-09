/**
 * 应用路径名册（`api.pathlist()` 的事实来源）。
 *
 * 一张静态名册 + 一堆**惰性**取值函数：注册的是「名称 + 一个返回路径的函数」，函数在
 * **调用 pathlist 的那一刻**才算，所以切目标、换会话、换 agent 之后拿到的永远是新的。
 * 每个 resolver 只从 `PathListContext` 里取料——上下文由宿主每轮现填（用户根、当前目标 id、
 * 当前 agent id），名册这边不 import 任何 store，保持纯计算。
 *
 * 返回值是**一整段文本**（不是结构化数组）：首行写一次公共前缀，其余一行一条，
 * 缩进即父子目录，子行只写父行之后的余段——比 JSON 数组省一大截 token，模型拿到即用。
 */

import { agentDirOf, agentMcpConfigPathOf } from '../agentPaths'
import { goalDir, goalFilesDir, nodeWorkspaceDir } from '../../learn/v4/paths'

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
  /** 当前轮所服务的节点（`@workspace` 锚到它自己的工作区） */
  nodeId?: string | null
}

export type PathResolver = (ctx: PathListContext) => string | null

export interface PathEntry {
  name: string
  /** 惰性取值：调用时才现算，注册之后不会冻结 */
  at: PathResolver
  /** 一行说明「这地方是干什么的」：光给路径名，模型不知道能往哪写、该读什么 */
  desc: string
}

/** 一条待渲染的路径：名称 + 说明 + 相对公共前缀的段序列 */
interface PathRow {
  name: string
  desc: string
  segs: string[]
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
 * 注册（或按名替换）一条路径项。名册是**幂等**的：同名重复注册只更新取值函数与说明，
 * 顺序保持首次注册的位次——宿主模块重复加载不会把清单越堆越长。
 * `desc` 必填：清单里只给路径名，模型不知道那地方该读什么、能往哪写。
 */
export function registerPath(name: string, at: PathResolver, desc: string): void {
  const trimmed = name.trim()
  if (!trimmed) return
  const hit = entries.find((e) => e.name === trimmed)
  if (hit) {
    hit.at = at
    hit.desc = desc.trim()
    return
  }
  entries.push({ name: trimmed, at, desc: desc.trim() })
}

/** 名册快照（只读，调试与测试用） */
export function registeredPaths(): Array<{ name: string; at: PathResolver; desc: string }> {
  return entries.map((e) => ({ name: e.name, at: e.at, desc: e.desc }))
}

/** 段序列的字典序：严格祖先一定排在子孙前面，且同一子树连续——栈式缩进才有意义 */
function compareSegs(a: string[], b: string[]): number {
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i += 1) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
  }
  return a.length - b.length
}

/** 缩进一级两个空格：够看清层级，又不会被空格本身吃掉 token */
const INDENT = '  '

/** `parent` 是不是 `child` 的严格祖先段序列（子行才谈得上「挂在父行下面」） */
function isStrictPrefix(parent: string[], child: string[]): boolean {
  if (parent.length === 0 || parent.length >= child.length) return false
  for (let i = 0; i < parent.length; i += 1) if (parent[i] !== child[i]) return false
  return true
}

/**
 * 把名册算成**一整段文本**：一行一条，缩进即父子目录。
 *
 * 两级省 token：公共前缀只在首行写一次（`prefix: ...`）；子行只写「父行之后的余段」，
 * 不重复父行已经交代过的段。所以 `goal` 那一行只写目标 id，`workspace` 只写 `workspaces`。
 * 不做结构化数组，模型拿到就能直接当路径用。
 */
export function pathListOf(ctx: PathListContext): string {
  const abs: Array<{ name: string; at: string; desc: string }> = []
  for (const e of entries) {
    let raw: string | null = null
    try {
      raw = e.at(ctx)
    } catch {
      raw = null
    }
    const v = (raw ?? '').trim()
    if (v) abs.push({ name: e.name, at: v, desc: e.desc })
  }
  if (!abs.length) return 'error: 当前还没有可用的应用路径（宿主没填上下文）'

  const split = abs.map((x) => ({
    name: x.name,
    desc: x.desc,
    segs: x.at.replace(/\\/g, '/').split('/').filter(Boolean),
  }))
  // 公共前缀：逐条收敛到共同段序列（盘符 `C:` 也是段，全同就整条吃掉）
  const first = split[0].segs
  let common = first.length
  for (const item of split.slice(1)) {
    let n = 0
    while (n < common && n < item.segs.length && item.segs[n] === first[n]) n += 1
    common = n
  }
  const prefix = first.slice(0, common).join('/')

  // 排序决定「谁挂在谁下面」：按段字典序（祖先必在子孙前，子树连续），栈式缩进才对得上
  const rows: PathRow[] = split
    .map((x) => ({ name: x.name, desc: x.desc, segs: x.segs.slice(common) }))
    .sort((a, b) => compareSegs(a.segs, b.segs))

  const lines: string[] = [`prefix: ${prefix}`]
  // 栈里只压**真祖先**行：余段为空的那条（就是 prefix 本身）不压栈，免得全体白缩一级
  const stack: PathRow[] = []
  for (const row of rows) {
    while (stack.length && !isStrictPrefix(stack[stack.length - 1].segs, row.segs)) stack.pop()
    const parent = stack.length ? stack[stack.length - 1] : null
    const tail = parent ? row.segs.slice(parent.segs.length) : row.segs
    const indent = INDENT.repeat(stack.length)
    // 说明跟在路径后面：省一次「这个目录能干什么」的来回猜测，又不额外占行
    lines.push(`${indent}${row.name}: ${tail.length ? tail.join('/') : '.'}${row.desc ? `  # ${row.desc}` : ''}`)
    if (row.segs.length) stack.push(row)
  }
  return lines.join('\n')
}

/* ---------- 内置名册：应用固有路径，全部惰性 ---------- */

// 用户目录：一切相对路径的根
registerPath('user', (c) => c.userRoot, '当前用户的数据目录，goals / agents 都在它下面')
// 数据根（跨用户看盘；一般是用户目录往上两级）
registerPath('root', (c) => c.storageRoot, 'unyra 数据根（users 的父目录），跨用户看盘用')
// 目标目录：所有目标（含其节点与工作区）的父目录
registerPath('goals', (c) => (c.userRoot ? joinAbs(c.userRoot, 'goals') : null), '全部目标的父目录，一个目标一个子目录')
// 当前目标目录
registerPath(
  'goal',
  (c) => (c.goalId ? joinAbs(c.userRoot, goalDir(c.goalId)) : null),
  '当前目标目录：节点、文档、workspaces 都在这下面',
)
// 当前目标的文件区（节点本地文件副本统一落在这里）
registerPath(
  'files',
  (c) => (c.goalId ? joinAbs(c.userRoot, goalFilesDir(c.goalId)) : null),
  '当前目标的文件区：文件节点引用 @files/{名} 时，副本实际落在这里',
)
// 当前节点的工作区（agent 本轮服务的节点；没有节点时退回工作区父目录）
registerPath(
  'workspace',
  (c) =>
    c.goalId
      ? c.nodeId
        ? joinAbs(c.userRoot, nodeWorkspaceDir(c.goalId, c.nodeId))
        : joinAbs(c.userRoot, goalDir(c.goalId), 'workspaces')
      : null,
  '当前节点的工作区：@workspace/{路径} 的相对根；没有当前节点时这里是所有节点工作区的父目录',
)
// 所有节点工作区的父目录（需要跨节点看盘时用）
registerPath(
  'workspaces',
  (c) => (c.goalId ? joinAbs(c.userRoot, goalDir(c.goalId), 'workspaces') : null),
  '当前目标下所有节点工作区的父目录，一个节点一个 workspaces/{nodeId}/ 子目录',
)
// 当前 agent 目录（agent.json / prompts / assets / skills / mcp.json 都在它下面）
registerPath(
  'agent',
  (c) => (c.agentId ? joinAbs(c.userRoot, agentDirOf(c.agentId)) : null),
  '当前 agent 目录：agent.json、prompts、assets、skills、mcp.json 都在这下面',
)
/*
 * 当前 agent **自己目录下**的 skills（用户 2026-12-03 的纠正）：不是任何全局技能目录。
 * 外部 skill 一个子目录一份 SKILL.md；work 里要读正文就顺着这条路径往下走。
 */
registerPath(
  'skills',
  (c) => (c.agentId ? joinAbs(c.userRoot, agentDirOf(c.agentId), 'skills') : null),
  '当前 agent 目录下的 skills：一个 skill 一个子目录（内含 SKILL.md 与 references / scripts）',
)
/*
 * MCP 服务器清单文件：`agents/{id}/mcp.json`。
 * 让模型/用户都能顺着一条路径找到它，改完文件下一轮 work 就按新清单连服务器。
 */
registerPath(
  'mcp',
  (c) => (c.agentId ? joinAbs(c.userRoot, agentMcpConfigPathOf(c.agentId)) : null),
  '当前 agent 的 MCP 服务器清单（json 文件）：servers[] 里每台一条，改完下一轮 work 生效',
)

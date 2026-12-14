/**
 * 交付账 → chip payload 的映射。
 *
 * 单独成文件：交付组件只负责画 UI，映射本身要能被副栏与测试直接复用；
 * 放在组件文件里会触发 Fast Refresh 的「组件文件不要导纯函数」规则。
 */
import type { DeliveryFile } from '../../../agent/delivery'
import type { ChipPayload } from '../../../lib/chipSyntax'
import type { LearnStore } from '../../../learn/types'
import type { NodeRecord } from '../../../learn/v4/types'
import { nodePathOf } from '../../../learn/paths'
import { getNode, getParent } from '../../../learn/v4/selectors'
import { chipResolveProblem, wsChipUserRel } from '../../../learn/chipRef'
import { wsRefOfRel } from '../../../learn/workspace'
import { goalDir } from '../../../learn/v4/paths'
import { localPathOfFileNode } from '../../../learn/fileNodeCopy'
import { liveLearnStore } from '../../../learn/store/live'
import { userAbsPath } from '../../../lib/storage'
import { resolveAliasUserRel } from '../../../learn/pathAliases'

const DOC_KIND_SUFFIX = /\/(教学|讲义|笔记|大纲|试卷|考试|试卷记录|作答记录)$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * 超级文档的两种形态都认：老节点 `kind:'superdoc'`，以及新形态——
 * files 里的 `.html` 文件节点（`kind:'file'` + `data.viewer === 'superdoc'`）。
 * 只认老形态时，交付里写着自己的 uuid 的超级文档会一路落到「普通节点文档」，
 * 点开是一张空白教学文档——「明明交付了，却打不开」。
 */
function superDocOf(path: string): NodeRecord | null {
  const p = path.replace(/\\/g, '/').trim()
  if (!UUID_RE.test(p)) return null
  const store = liveLearnStore()
  if (!store) return null
  const rec = getNode(store, p)
  if (!rec) return null
  if (rec.kind === 'superdoc') return rec
  if (rec.kind === 'file' && (rec as NodeRecord<'file'>).data.viewer === 'superdoc') return rec
  return null
}

/**
 * 超级文档 → chip payload。nodeId 给**宿主**（历史写法，宿主 + 名字还能按名字找）；
 * 宿主找不到时给超级文档自己——打开侧认节点自身的形态（learn/nodeTab），照样打得开。
 */
function superChipOf(rec: NodeRecord, goalId?: string): ChipPayload {
  const store = liveLearnStore()
  const host = store ? getParent(store, rec.id) : undefined
  return {
    type: 'super',
    nodeId: host?.id ?? rec.id,
    name: rec.title,
    goalId: rec.goalId || goalId,
  }
}

/**
 * 一条绝对路径落在哪张超级文档文件卡上（没有就是普通文件）。
 *
 * 相对 `@files/名字.html` 在没有目标限定时会指向不同副本，所以先认交付账带的 goalId；
 * 只在唯一命中时才跨目标猜。
 */
function superFileNodeAtPath(
  store: LearnStore,
  abs: string,
  goalId?: string,
): NodeRecord<'file'> | undefined {
  const key = abs.replace(/\\/g, '/')
  const hits = Object.values(store.nodes).filter((n): n is NodeRecord<'file'> => {
    if (n.kind !== 'file') return false
    const file = n as NodeRecord<'file'>
    if (file.data.viewer !== 'superdoc') return false
    return localPathOfFileNode(store, file)?.replace(/\\/g, '/') === key
  })
  return hits.find((n) => n.goalId === goalId) ?? (hits.length === 1 ? hits[0] : undefined)
}

function normPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
}

/**
 * 交付账里的「数据树路径」→ 真实节点。
 *
 * 交付账不保证带 nodeId，path 通常是 `nodePathOf` 产出的标题链（如「目标/节点/大纲」）。
 * 先按完整标题路径精确匹配，再走类型后缀兜底；不能一上来就砍掉 `/大纲`——节点本身
 * 就可能叫「大纲」，砍掉会把大纲错开成上级文档。
 */
function nodeByTitlePath(store: LearnStore, path: string, goalId?: string): NodeRecord | null {
  const want = normPath(path)
  if (!want) return null
  const all = Object.values(store.nodes)
  const ordered = goalId
    ? [...all.filter((n) => n.goalId === goalId), ...all.filter((n) => n.goalId !== goalId)]
    : all
  let suffixMatch: { node: NodeRecord; full: string } | null = null
  for (const node of ordered) {
    if (!node.goalId) continue
    const full = normPath(nodePathOf(store, node.goalId, node.id))
    if (full === want) return node
    // 交付账可能省略目标根与中间层（如「大纲/第0阶段/…」）；按标题路径后缀兜底
    if (full.endsWith('/' + want) && (!suffixMatch || full.length < suffixMatch.full.length)) {
      suffixMatch = { node, full }
    }
  }
  return suffixMatch?.node ?? null
}

/**
 * 把一条交付账还原成可打开的 chip payload。
 *
 * 副栏与页签两条路共用这一份映射：有聊天副栏时点开进副栏，没有副栏宿主
 * （例如独立文档工作区）仍按原来的页签 / 本地文件打开器走。
 */
export function deliveryChipOf(file: DeliveryFile, fallbackGoalId?: string): ChipPayload | null {
  const p = file.path.replace(/\\/g, '/').trim()
  if (!p) return null
  const goalId = file.goalId || fallbackGoalId

  // 超级文档：交付账里存的是它的 uuid，按 uuid 反查（两种形态都认）
  const superDoc = superDocOf(p)
  if (superDoc) return superChipOf(superDoc, goalId)

  // 1. 磁盘绝对路径：副栏读文件；没有副栏时仍交本地文件打开器
  const isAbs = /^[a-zA-Z]:[/\\]|^[/\\]{2}|^\//.test(p)
  if (isAbs) {
    return { type: 'local', path: p, title: file.note || p.split('/').pop() }
  }

  // 1b. 相对别名：@files/… 是目标文件区的真实文件；@workspace/… 挂到交付节点自己的工作区
  if (p.startsWith('@')) {
    const rel = resolveAliasUserRel(p, { goalId, nodeId: file.nodeId ?? null })
    if (rel) {
      const last = p.split('/').pop() ?? ''
      if (/^@files\//i.test(p) || /^@goal\//i.test(p)) {
        const abs = userAbsPath(rel)
        if (abs) {
          /*
            交付里写的可能是超级文档的**源文件**（`@files/x.html`），而不是它的 uuid：
            这条路径能认出是哪张文件卡时，开查看器——把可交互 HTML 摊在文本编辑器里，
            用户看到的就是一堆源码，「打不开」的观感和开错页签一样糟。
          */
          const store = liveLearnStore()
          const owner = store ? superFileNodeAtPath(store, abs, goalId) : undefined
          if (owner) return superChipOf(owner, goalId)
          return { type: 'local', path: abs, title: file.note || last }
        }
      }
      return { type: 'ws', path: p, goalId, nodeId: file.nodeId, title: file.note || last }
    }
  }

  // 2. 数据树节点：交付账里常只记标题链（不带 nodeId），先按真实节点解析，
  //    这样同名节点不会被当成类型后缀砍掉，超级文档也能找到宿主。
  const store = liveLearnStore()
  const node = store ? nodeByTitlePath(store, p, goalId) : null
  if (node) {
    if (node.kind === 'doc') return { type: 'doc', nodeId: node.id, path: p, goalId: node.goalId || goalId }
    if (node.kind === 'superdoc' || (node.kind === 'file' && (node as NodeRecord<'file'>).data.viewer === 'superdoc')) {
      return superChipOf(node, goalId)
    }
    if (node.kind === 'exam') return { type: 'attempt', path: p, goalId: node.goalId || goalId }
  }

  // 3. 试卷/考试记录
  const isExam = /\/(试卷|考试|试卷记录|作答记录)$/.test(p)
  if (isExam) {
    return { type: 'attempt', path: p.replace(DOC_KIND_SUFFIX, ''), goalId }
  }

  // 4. 工作区文件（代码工程、资源、配置文件等）
  const last = p.split('/').pop() ?? ''
  const extMatch = last.match(/\.([a-z0-9]{1,8})$/i)
  const ext = extMatch ? extMatch[1].toLowerCase() : ''
  const isWorkspace = /(^|\/)workspace(\/|$)/i.test(p) || (ext !== '' && ext !== 'md')

  if (isWorkspace) {
    return {
      type: 'ws',
      path: p,
      goalId,
      nodeId: file.nodeId,
      title: file.note || last,
    }
  }

  // 5. 普通节点文档：剥除可能由模型附加的 .md 后缀或 /教学 等类型词
  if (file.nodeId) {
    return { type: 'doc', nodeId: file.nodeId, path: p, goalId }
  }

  const cleanDocPath = p.replace(/\.md$/i, '').replace(DOC_KIND_SUFFIX, '').trim()
  return { type: 'doc', path: cleanDocPath, goalId }
}

/**
 * 一条交付**能不能点开**的判定结果。
 *
 * 组件不再「先画成按钮、点不动再说」：渲染前先定位一次，定位不到／目标已删的
 * 直接降级成裸文本（见 DeliveryBlock）。这里同时给出磁盘落点（local / ws），
 * 让组件再补一道**存在性复核**——节点索引还在、磁盘文件已被删的情况只有那一道能发现。
 */
export interface DeliveryTarget {
  payload: ChipPayload | null
  /** 打不开的原因；null 表示可点 */
  problem: string | null
  /** 磁盘落点（local / ws 才有）：组件拿它做一次 files.stat */
  absPath: string | null
}

/**
 * 交付行 → 可交互性判定。
 *
 * `problem` 与 `chipResolveProblem`（chip.build / chip.check 用的同一份规则）同源：
 * 那里说能定位，点击时的 opener 就能开。定位不到就返回一句人话给 tooltip，
 * 组件据此把按钮换成纯文本——不再出现「点一下毫无反应」的交付行。
 */
export function deliveryTargetOf(file: DeliveryFile, fallbackGoalId?: string): DeliveryTarget {
  const payload = deliveryChipOf(file, fallbackGoalId)
  if (!payload) return { payload: null, problem: '这条交付定位不到（路径为空，或宿主节点已删）', absPath: null }

  const store = liveLearnStore()
  const problem = store ? chipResolveProblem(store, payload) : null

  // 磁盘落点：本地文件直接用绝对路径；工作区文件先换算成「相对当前用户」再拼绝对路径
  let absPath: string | null = null
  if (payload.type === 'local') {
    absPath = payload.path ?? null
  } else if (payload.type === 'ws' && payload.path && !payload.dir && store) {
    const rel = wsChipUserRel(store, payload.path, payload.goalId || fallbackGoalId, payload.nodeId)
    absPath = rel ? userAbsPath(rel) : null
  }

  return { payload, problem, absPath }
}

/**
 * 一条工作区交付在磁盘上**可能落进的几个地方**（相对当前用户，按优先级）。
 *
 * 为什么不止一个：`workspace/文件.ext` 这种写法没有唯一解释——
 * ① 交付账的合约口径是「目标根节点的工作区」`goals/{goal}/workspaces/{根节点}/…`；
 * ② 可 agent 真正写盘走的是 `files.*` 与 `browser.saveTo`，它们把相对路径直译成
 *    `users/{uid}/…`，于是同一个 `workspace/x.md` 落在 `users/{uid}/workspace/x.md`；
 * ③ 还有照 `api.pathlist` 的 `workspace` 行拼出来的目标级扁平目录
 *    `goals/{goal}/workspaces/x.md`。
 * 三处都真实存在过（2026-12-04 的四份 browser 实测产物全在 ②）。这里不做取舍，
 * 一律列出来交给磁盘复核挑——写侧口径以后怎么收敛，这一层都不会再错。
 */
function workspaceRels(store: LearnStore | null, raw: string, goalId?: string, nodeId?: string): string[] {
  const p = normPath(raw)
  const out: string[] = []
  const push = (rel: string | null | undefined) => {
    if (!rel) return
    const v = normPath(rel)
    if (v && !out.includes(v)) out.push(v)
  }
  // ① 合约口径（目标根 / 所指节点的工作区）
  if (store) push(wsChipUserRel(store, p, goalId, nodeId))
  // ② 写侧真实落点：相对当前用户直译
  push(p)
  // ③ 目标级 workspaces 扁平目录
  if (goalId) {
    const rest = p.replace(/^workspace\//i, '')
    if (rest !== p) push(`${goalDir(goalId)}/workspaces/${rest}`)
  }
  return out
}

/**
 * 交付行 → **有序候选**（第一条是合约口径，其后是兜底落点）。
 *
 * 组件按顺序问磁盘，第一个真存在的就是用户点开的那份；非工作区交付（节点文档、
 * 超级文档、外部绝对路径、试卷）天然只有一条，原样返回。这样「指针对不对」不再靠
 * 猜：磁盘说了算。
 */
export function deliveryTargetsOf(file: DeliveryFile, fallbackGoalId?: string): DeliveryTarget[] {
  const single = deliveryTargetOf(file, fallbackGoalId)
  if (single.payload?.type !== 'ws' || single.payload.dir) return [single]

  const store = liveLearnStore()
  const goalId = single.payload.goalId || fallbackGoalId
  const raw = file.path
  const last = normPath(raw).split('/').pop() ?? ''
  const title = file.note || last

  return workspaceRels(store, raw, goalId, file.nodeId).map((rel, i): DeliveryTarget => {
    const absPath = userAbsPath(rel)
    // 第一条是合约口径：路径原样交回去（wsChipUserRel 是确定性的，重算必然回到这条 rel），
    // 这样点开走的是 ws 页签，落点在资源管理器的工作区树里。
    if (i === 0 && store) {
      const payload: ChipPayload = {
        type: 'ws',
        path: raw,
        ...(goalId ? { goalId } : {}),
        ...(file.nodeId ? { nodeId: file.nodeId } : {}),
        title,
      }
      return { payload, problem: chipResolveProblem(store, payload), absPath }
    }
    // 兜底落点：只有真落在某个节点工作区里才配 ws 页签，其余一律当本地文件开
    const insideNode = store ? wsRefOfRel(store, rel) : null
    if (store && insideNode) {
      const payload: ChipPayload = { type: 'ws', path: rel, ...(goalId ? { goalId } : {}), title }
      return { payload, problem: chipResolveProblem(store, payload), absPath }
    }
    return absPath
      ? { payload: { type: 'local', path: absPath, title }, problem: null, absPath }
      : { payload: null, problem: '这条交付定位不到（工作区路径解析不出磁盘位置）', absPath: null }
  })
}

/** 页签与本地文件列表的反序列化：指向已不存在的东西的页签一律丢掉，本地文件只校验形状、不查磁盘。 */

import { isAlwaysPinnedRef, newBlankKey, newWebKey, tabKey } from '../../tabs'
import type { DocScroll, DocView, FavoriteItem, FavoriteRef, KnowledgeNode, LearnTab, LocalFile, TabRef } from '../../types'
import type { Exam } from '../../exam'
import type { AgentProfileId } from '../../../agent/agentProfile'
import { sortLocalFiles } from '../../localfiles'
import { favoriteKey } from '../../favorites'
import { isSafeAgentBrowserScope } from '../../../../shared/agentWebScope'

/* ---------- 页签与本地文件列表 ---------- */

/**
 * 校验页签列表：指向不存在的东西的页签一律丢掉。
 *
 * 为什么必须校验而不是原样收下：state.json 是会被手改的，节点也可能在别的机器上
 * （或另一个用户的数据目录里）被删过。留着一个指向空处的页签，点开是一片空白，
 * 用户只会以为「文件坏了」——不如当场不认它。
 *
 * 单个页签的校验抽出来给 learn/groups 的 normalizeDocs 用：分组那一层只管结构
 * （哪个页签在哪一组），「这个页签指向的东西还在不在」是 store 的事。
 */
export function normalizeTab(raw: unknown, byId: Map<string, KnowledgeNode>): LearnTab | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const ref = normalizeTabRef(r.ref, byId)
  if (!ref) return null
  // 视图只住在页签上（LearnTab.view）：老 state.json 里的视图（页签层或 ref 层都有，
  // 对偶页签时代的遗留）在这里收拢到页签层、ref 上的剥掉；页签 id 由 tabKey 重算——
  // 同一份文档的两枚对偶页签从此撞成同一枚，由 normalizeDocs 的「同 id 只认第一次」去重合并。
  const rawRef = (r.ref ?? {}) as Record<string, unknown>
  const view: DocView | undefined =
    r.view === 'source' || r.view === 'preview'
      ? r.view
      : rawRef.view === 'source' || rawRef.view === 'preview'
        ? rawRef.view
        : undefined
  const id = tabKey(ref)
  const pinned = isAlwaysPinnedRef(ref)
    ? true
    : r.pinned === true
      ? true
      : r.pinned === false
        ? false
        : undefined
  return {
    id,
    ref,
    ...(view ? { view } : {}),
    ...(pinned !== undefined ? { pinned } : {}),
    createdAt:
      typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) ? r.createdAt : Date.now(),
  }
}

function normalizeTabRef(raw: unknown, byId: Map<string, KnowledgeNode>): TabRef | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (r.kind === 'local') {
    if (!(typeof r.path === 'string' && r.path)) return null
    return {
      kind: 'local',
      path: r.path,
      ...(typeof r.title === 'string' && r.title ? { title: r.title } : {}),
      ...(typeof r.fileNodeId === 'string' && r.fileNodeId ? { fileNodeId: r.fileNodeId } : {}),
      ...(typeof r.goalId === 'string' && r.goalId ? { goalId: r.goalId } : {}),
    }
  }
  // 网页页签不挂节点：只认 http(s) 与空（起始页）；身份 key 缺了现场补一枚（页签各自独立）
  if (r.kind === 'web') {
    const url = typeof r.url === 'string' ? r.url : ''
    if (url && !/^https?:\/\//i.test(url)) return null
    const key = typeof r.key === 'string' && r.key ? r.key : newWebKey()
    const owner = r.owner === 'agent' ? 'agent' : undefined
    if (owner === 'agent') {
      // agent 页签的作用域是数据隔离的根：id 不合法就不收，绝不回落成用户页签
      const agentId = typeof r.agentId === 'string' ? r.agentId : ''
      if (!isSafeAgentBrowserScope(agentId)) return null
      return { kind: 'web', url, key, owner: 'agent', agentId }
    }
    return { kind: 'web', url, key }
  }
  // 设置页、用户页、终端页、用量页与日程表：全局各只有一份，没有需要校验的「指向」，形状对就收下
  if (r.kind === 'settings' || r.kind === 'user' || r.kind === 'terminal' || r.kind === 'usage' || r.kind === 'schedule' || r.kind === 'knowledge') return { kind: r.kind }
  // 插件配置页：pluginId 是 uuid 目录名，pageId 是插件内页 id；缺 pluginId 的丢掉
  if (r.kind === 'pluginPage') {
    const pluginId = typeof r.pluginId === 'string' ? r.pluginId.trim() : ''
    if (!pluginId) return null
    const pageId = typeof r.pageId === 'string' && r.pageId.trim() ? r.pageId.trim() : undefined
    return { kind: 'pluginPage', pluginId, ...(pageId ? { pageId } : {}) }
  }
  // 视频学习（实验）：同样全局一份。绑定到目标的视频页签带 goalId（页签组的归属判据，
  // 见 groups/goals 的 video 分支）；它不是身份（tabKey 只看 videoId），形状不对就丢掉
  if (r.kind === 'video') {
    const videoId = typeof r.videoId === 'string' && r.videoId.trim() ? r.videoId.trim() : ''
    const nodeId =
      typeof r.nodeId === 'string' && r.nodeId.trim()
        ? r.nodeId.trim()
        : typeof r.videoNodeId === 'string' && r.videoNodeId.trim()
          ? r.videoNodeId.trim()
          : ''
    const goalId = typeof r.goalId === 'string' && r.goalId.trim() ? r.goalId.trim() : ''
    return nodeId
      ? { kind: 'video', nodeId, ...(videoId ? { videoId } : {}), ...(goalId ? { goalId } : {}) }
      : videoId
        ? { kind: 'video', videoId, ...(goalId ? { goalId } : {}) }
        : { kind: 'video' }
  }
  // 插件文档页签：纯静态文档，没有可校验的指向
  // 记忆页签一枚目标一份：goalId 缺了（或不是字符串）就没法认领，丢弃
  if (r.kind === 'mind') {
    const goalId = typeof r.goalId === 'string' ? r.goalId : ''
    return goalId ? { kind: 'mind', goalId } : null
  }
  // 内置提示词只读页签：文件是否还在由页面渲染时判断，这里只校验形状
  if (r.kind === 'prompt') {
    const agentId = typeof r.agentId === 'string' ? r.agentId.trim() : ''
    const fileId = typeof r.fileId === 'string' ? r.fileId.trim() : ''
    const title = typeof r.title === 'string' ? r.title.trim() : ''
    if (!agentId || !fileId) return null
    return {
      kind: 'prompt',
      agentId: agentId as AgentProfileId,
      layer: r.layer === 'work' ? 'work' : 'role',
      fileId,
      title: title || fileId,
    }
  }
  // 旧「智能体设置」页签（那枚全局的超级导师设置，kind 已删）：并入统一设置页的智能体分页
  if (r.kind === 'agentSettings') return { kind: 'settings' }
  // 单智能体设置页签：agentId 是认领它的全部身份，缺了就没法显示是谁的设置，丢弃
  if (r.kind === 'agentProfile') {
    const agentId = typeof r.agentId === 'string' ? r.agentId.trim() : ''
    return agentId ? { kind: 'agentProfile', agentId: agentId as AgentProfileId } : null
  }
  if (r.kind === 'classroom') {
    const nodeId =
      typeof r.nodeId === 'string' && r.nodeId.trim()
        ? r.nodeId.trim()
        : typeof r.classroomId === 'string' && r.classroomId.trim()
          ? r.classroomId.trim()
          : ''
    const goalId = typeof r.goalId === 'string' && r.goalId ? r.goalId : undefined
    return nodeId ? { kind: 'classroom', nodeId, ...(goalId ? { goalId } : {}) } : null
  }
  if (r.kind === 'agentTeam') {
    const goalId = typeof r.goalId === 'string' && r.goalId.trim() ? r.goalId.trim() : undefined
    return { kind: 'agentTeam', ...(goalId ? { goalId } : {}) }
  }
  if (r.kind === 'blank') {
    return { kind: 'blank', key: typeof r.key === 'string' && r.key ? r.key : newBlankKey() }
  }
  // 大纲导读（只读页签）：认大纲成员 id。不查宿主节点在不在——宿主没了页签还开着时
  // 由渲染层说一句「这份大纲已经不在了」（与试卷副本同一待遇）
  if (r.kind === 'guide') {
    const nodeId =
      typeof r.nodeId === 'string' && r.nodeId
        ? r.nodeId
        : typeof r.outlineId === 'string' && r.outlineId
          ? r.outlineId.startsWith('o:')
            ? r.outlineId
            : `o:${r.outlineId}`
          : ''
    const goalId = typeof r.goalId === 'string' && r.goalId ? r.goalId : undefined
    return nodeId ? { kind: 'guide', nodeId, ...(goalId ? { goalId } : {}) } : null
  }
  const nodeId = typeof r.nodeId === 'string' ? r.nodeId : ''
  if (r.kind === 'outline') {
    const goalId = typeof r.goalId === 'string' && r.goalId ? r.goalId : undefined
    return nodeId ? { kind: 'outline', nodeId, ...(goalId ? { goalId } : {}) } : null
  }
  // 试卷：nodeId 就是试卷节点；旧形状的 examId 兜底。attemptId 缺失 = 打开卷子原件。
  if (r.kind === 'exam') {
    const examId =
      nodeId || (typeof r.examId === 'string' && r.examId ? r.examId : '')
    const attemptId = typeof r.attemptId === 'string' && r.attemptId ? r.attemptId : undefined
    return examId ? { kind: 'exam', nodeId: examId, ...(attemptId ? { attemptId } : {}) } : null
  }
  if (r.kind === 'note') {
    const legacyNote = typeof r.note === 'string' ? r.note : ''
    const host = byId.get(nodeId)
    const target = legacyNote
      ? (host?.notes ?? []).find((n) => n.name.toLowerCase() === legacyNote.toLowerCase())
      : [...byId.values()].flatMap((n) => n.notes ?? []).find((n) => n.id === nodeId)
    return target ? { kind: 'note', nodeId: target.id } : null
  }
  if (r.kind === 'super') {
    const legacyName = typeof r.name === 'string' ? r.name : ''
    const host = byId.get(nodeId)
    const target = legacyName
      ? (host?.superdocs ?? []).find((n) => n.name.toLowerCase() === legacyName.toLowerCase())
      : [...byId.values()].flatMap((n) => n.superdocs ?? []).find((n) => n.id === nodeId)
    return target ? { kind: 'super', nodeId: target.id } : null
  }
  const node = byId.get(nodeId)
  if (!node) return null
  if (r.kind === 'teach') return { kind: 'teach', nodeId }
  // 工作区内部文件：节点在（上面查过）就收下；文件本身在不在磁盘**不查**——
  // 与本地文件同一条纪律（查存在性要逐个访问磁盘，而这一步在启动的关键路径上），
  // 点开时读不到会由 LocalDoc 说一句「文件不在了」并关掉页签。seg 是判空的全部要求。
  if (r.kind === 'ws') {
    const seg = typeof r.seg === 'string' ? r.seg.trim().replace(/\\/g, '/') : ''
    if (!seg || seg.startsWith('/') || seg.split('/').some((s) => !s || s === '.' || s === '..')) return null
    return { kind: 'ws', nodeId, seg }
  }
  return null
}

/**
 * 「读到哪儿了」的那张表：键是页签 id，值是像素位置。
 *
 * 只认**有限、非负**的数——手改过的 state.json 里塞进一个 NaN 或负数，
 * 该退回「从头读」，而不是把整份状态读不出来。键不做校验：页签 id 指向的东西
 * 可能已经不在了（那个节点被删了），而那时这张表里多一条没人看的记录并不碍事，
 * 页签自己会在归一化时被丢掉。
 */
export function normalizeDocScroll(raw: unknown): DocScroll {
  if (!raw || typeof raw !== 'object') return {}
  const out: DocScroll = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key || typeof value !== 'number' || !Number.isFinite(value) || value < 0) continue
    out[key] = Math.round(value)
  }
  return out
}

/**
 * 本地文件列表：只校验形状（路径非空），**不查文件还在不在**。
 *
 * 查存在性要逐个访问磁盘，而这一步在启动的关键路径上；列表里的文件后来被删掉是常态，
 * 点开时报一句「文件不在了」并从列表里摘掉，代价小得多。
 */
export function normalizeLocalFiles(raw: unknown): LocalFile[] {
  if (!Array.isArray(raw)) return []
  const now = Date.now()
  const out: LocalFile[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const r = item as Record<string, unknown>
    const path = typeof r.path === 'string' ? r.path : ''
    if (!path) continue
    if (out.some((f) => f.path === path)) continue
    const name = typeof r.name === 'string' && r.name ? r.name : path
    out.push({ path, name, openedAt: typeof r.openedAt === 'number' && Number.isFinite(r.openedAt) ? r.openedAt : now })
  }
  return sortLocalFiles(out)
}

/**
 * 收藏分组的登记表：只认非空字符串（trim / 64 字上限），同名只留一条，顺序照旧。
 * 组名同时长在成员身上（FavoriteItem.group），这里只登记「组本身」——空组靠它存在。
 */
export function normalizeFavGroups(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const name = item.trim().slice(0, 64)
    if (!name || out.includes(name)) continue
    out.push(name)
  }
  return out
}

/**
 * 收藏列表：与页签同一条纪律——指向不存在的东西的收藏当场丢掉（节点被删、笔记改名、
 * 考试记录清掉，收藏就成了空指），网页只认 http(s)，本地文件只校验形状（文件后来被删
 * 是常态，点开时再报）。同一身份只留一条，顺序照旧（收藏的先后就是列表的先后）。
 */
export function normalizeFavorites(
  raw: unknown,
  byId: Map<string, KnowledgeNode>,
  exams: Exam[],
): FavoriteItem[] {
  if (!Array.isArray(raw)) return []
  const now = Date.now()
  const out: FavoriteItem[] = []
  const push = (ref: FavoriteRef, at: number, group?: string): void => {
    if (out.some((f) => favoriteKey(f) === favoriteKey(ref))) return
    // 分组名是展示与管理用的附件（见 learn/favorites）：形状不对就当没有
    const g = typeof group === 'string' ? group.trim().slice(0, 64) : ''
    out.push({ ...ref, at: Number.isFinite(at) && at > 0 ? at : now, ...(g ? { group: g } : {}) })
  }
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const r = item as Record<string, unknown>
    const at = typeof r.at === 'number' ? r.at : NaN
    const group = typeof r.group === 'string' ? r.group : undefined
    if (r.kind === 'local') {
      if (typeof r.path === 'string' && r.path) {
        push({ kind: 'local', path: r.path, ...(typeof r.title === 'string' && r.title ? { title: r.title } : {}) }, at, group)
      }
      continue
    }
    if (r.kind === 'web') {
      if (typeof r.url === 'string' && /^https?:\/\//i.test(r.url)) {
        const fav: FavoriteRef = { kind: 'web', url: r.url }
        // 标题与站点图标是收藏那一刻记下的展示信息（见 types 的 web 分支）；形状不对或超长就弃掉/截断
        if (typeof r.title === 'string' && r.title.trim()) fav.title = r.title.trim().slice(0, 200)
        if (typeof r.icon === 'string' && /^https?:\/\//i.test(r.icon)) fav.icon = r.icon
        push(fav, at, group)
      }
      continue
    }
    const nodeId = typeof r.nodeId === 'string' ? r.nodeId : ''
    const node = byId.get(nodeId)
    if (r.kind === 'teach') {
      if (node) push({ kind: 'teach', nodeId }, at, group)
    } else if (r.kind === 'outline') push({ kind: 'outline', nodeId }, at, group)
    else if (r.kind === 'note') {
      const legacyNote = typeof r.note === 'string' ? r.note : ''
      const target = legacyNote
        ? (node?.notes ?? []).find((n) => n.name.toLowerCase() === legacyNote.toLowerCase())
        : [...byId.values()].flatMap((n) => n.notes ?? []).find((n) => n.id === nodeId)
      if (target) push({ kind: 'note', nodeId: target.id }, at, group)
    } else if (r.kind === 'super') {
      const legacyName = typeof r.name === 'string' ? r.name : ''
      const target = legacyName
        ? (node?.superdocs ?? []).find((n) => n.name.toLowerCase() === legacyName.toLowerCase())
        : [...byId.values()].flatMap((n) => n.superdocs ?? []).find((n) => n.id === nodeId)
      if (target) push({ kind: 'super', nodeId: target.id }, at, group)
    } else if (r.kind === 'exam') {
      const examId =
        nodeId || (typeof r.examId === 'string' ? r.examId : '')
      const attemptId = typeof r.attemptId === 'string' && r.attemptId ? r.attemptId : undefined
      const exam = exams.find((e) => e.id === examId)
      if (exam && attemptId && !exam.attempts.some((a) => a.id === attemptId)) continue
      if (exam) push({ kind: 'exam', nodeId: examId, ...(attemptId ? { attemptId } : {}) }, at, group)
    }
  }
  return out
}

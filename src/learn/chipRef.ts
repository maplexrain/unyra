/**
 * 这个文件负责：把一份 chip 引用（#[{…}] 的 payload）还原成能打开的**页签身份**（TabRef）。
 *
 * 导师在交付里写的 chip 只带模型自然知道的东西（路径、名字、考试 id），打开时得查一遍
 * 数据树——路径是 nodeDocPath 的产物，这里做的就是那次反查：先信 chip 带来的 nodeId
 * （宿主自己拖出来的都带，路径对得上就直接用），没有或对不上再遍历全部节点比对路径。
 * 试卷原件没有页签形态（它是「开考」的入口，不是一份文档），这里返回 null，
 * 由 opener 分流到考试窗口。
 */

import type { ChipPayload } from '../lib/chipSyntax'

import { nodeFilePath, DOCS_DIR, WORKSPACE_DIR, GOALS_DIR } from './v4/paths'
import { nodePathOf } from './paths'
import { nodeById, nodesOf, normalizeKey, prereqIds, notesOf } from './v4/view'
import { getNode, getNodesByKind, getSuperdocsOfDoc } from './v4/selectors'
import { tabRefForNode } from './nodeTab'
import { toExam } from './v4/examOps'
import { newWebKey } from './tabs'
import { wsJoin, wsRefOfRel, wsRelOf } from './workspace'
import { resolveAliasUserRel } from './pathAliases'
import type { KnowledgeNode, LearnStore, TabRef } from './types'
import type { Exam, ExamAttempt } from './exam'

/** 规整外来路径：反斜杠 → 斜杠、去掉开头的 ./（导师与文件管理器给的写法不统一） */
function normPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '')
}

/**
 * ws chip 的 path → 「相对当前用户」的磁盘路径；两种写法都认，落点才是同一个文件：
 * - 宿主拖出来的：本来就是磁盘路径（`docs/…/workspace/…`），原样通过；
 * - 导师写的：workspace api 的「节点路径 + 文件段」口径（见 wsChipRel），对着数据树现查。
 * 解析不出返回 null（点开的人给一句「引用的东西不在了」）。
 */
export function wsChipUserRel(store: LearnStore, raw: string, goalId?: string, nodeId?: string): string | null {
  const p = normPath(raw)
  if (!p) return null
  if (p.startsWith('@')) {
    return resolveAliasUserRel(p, { goalId: goalId ?? store.activeGoalId, nodeId: nodeId ?? null })
  }
  if (p.startsWith(DOCS_DIR + '/') || p.startsWith(GOALS_DIR + '/')) return p
  return wsChipRel(store, p, goalId)
}

/**
 * 导师写的 ws chip 路径 → 相对当前用户的磁盘路径。
 *
 * 导师手上 workspace api 的路径口径是「节点路径 + 文件段」（`极限/数据/实验.csv`、
 * `#节点id/报告.md`、常带上目标根标题的前缀）——这是它回执里的 label，它拿不到
 * `docs/…/workspace/…` 这种磁盘路径。这里对着数据树现查换算：节点链**严格**按
 * key/id 往下走，走到头剩下的全部当文件段（与 ops/workspace 的 resolveWs 同一条规矩；
 * 没有「当前节点」可锚——chip 是点击时才解释的，必须自包含）。解析不出返回 null。
 */
function wsChipRel(store: LearnStore, raw: string, goalId?: string): string | null {
  const segments = raw.split('/').map((s) => s.trim()).filter(Boolean)
  if (!segments.length) return null
  let cursor: KnowledgeNode | undefined
  let i = 0
  const first = segments[0]

  const targetGoal = (goalId ? store.goals.find((g) => g.id === goalId) : null)
    ?? (store.activeGoalId ? store.goals.find((g) => g.id === store.activeGoalId) : null)
  const defaultRoot = targetGoal
    ? nodesOf(store).find((n) => n.goalId === targetGoal.id)
    : nodesOf(store)[0]

  if (first.startsWith('#')) {
    cursor = nodesOf(store).find((n) => n.id === first.slice(1).trim())
    i = 1
  } else if (first === WORKSPACE_DIR) {
    // 兼容以 workspace/... 开头的手写路径：锚在目标的根节点
    cursor = defaultRoot
    if (cursor) i = 1
  } else {
    // 第一段：目标根标题 / 目标根 id / 任一节点的标题或 id（导师常把根标题写在前缀里）
    const matchedRoot = (defaultRoot && (defaultRoot.key === normalizeKey(first) || defaultRoot.id === first))
      ? defaultRoot
      : store.goals.map((g) => nodeById(store, g.rootNodeId)).find((n): n is KnowledgeNode => !!n && (n.key === normalizeKey(first) || n.id === first))
    cursor = matchedRoot ?? nodesOf(store).find((n) => n.key === normalizeKey(first) || n.id === first)
    if (cursor) i = 1
  }
  if (!cursor) return null
  const nodeGoalId = cursor.goalId
  for (; i < segments.length; i++) {
    const seg = segments[i]
    const cur: KnowledgeNode = cursor
    const child = prereqIds(store, cur.id)
      .map((id) => nodeById(store, id))
      .find((n): n is KnowledgeNode => !!n && n.goalId === nodeGoalId && (n.key === normalizeKey(seg) || n.id === seg))
    if (!child) break
    cursor = child
  }
  const base = wsRelOf(store, cursor.id)
  if (!base) return null
  // 「节点/workspace/文件」这种手写格式：workspace 这一段与 base 本身重复，吃掉一段再拼
  // （节点目录里不能再有同名子节点，所以文件段开头这个词只可能是它；真在 workspace 里
  // 又套了一层 workspace 的，写两层照样能到——只吃第一段）
  const rest = segments.slice(i)
  if (rest[0] === WORKSPACE_DIR) rest.shift()
  return wsJoin(base, rest)
}

export function findExamFromChip(store: LearnStore, p: ChipPayload): Exam | undefined {
  const exams = getNodesByKind(store, 'exam').map((r) => toExam(store, r))
  if (p.examId) {
    const found = exams.find((e) => e.id === p.examId)
    if (found) return found
  }
  if (p.attemptId) {
    const found = exams.find((e) => e.attempts.some((a: ExamAttempt) => a.id === p.attemptId))
    if (found) return found
  }
  if (p.nodeId) {
    const found = exams.filter((e) => e.nodeId === p.nodeId).sort((a, b) => b.createdAt - a.createdAt)[0]
    if (found) return found
  }
  if (p.path) {
    const wanted = p.path.replace(/\/(教学|讲义|笔记|大纲|试卷|考试|考试记录|试卷记录)$/, '').replace(/\\/g, '/').trim().replace(/\/+$/, '')
    const targetGoalId = p.goalId || store.activeGoalId
    const candidateNodes = targetGoalId
      ? [
          ...nodesOf(store).filter((n) => n.goalId === targetGoalId),
          ...nodesOf(store).filter((n) => n.goalId !== targetGoalId),
        ]
      : nodesOf(store)
    const targetNode =
      candidateNodes.find((n) => !!n.goalId && nodePathOf(store, n.goalId, n.id).toLowerCase() === wanted.toLowerCase()) ??
      candidateNodes.find((n) => n.title.toLowerCase() === wanted.toLowerCase() || n.key === normalizeKey(wanted)) ??
      candidateNodes.find((n) => wanted.toLowerCase().endsWith(n.title.toLowerCase()))
    if (targetNode) {
      const found = exams.filter((e) => e.nodeId === targetNode.id).sort((a, b) => b.createdAt - a.createdAt)[0]
      if (found) return found
    }
  }
  return undefined
}

export function tabRefFromChip(store: LearnStore, p: ChipPayload): TabRef | null {
  // 网页：网址就是身份，现场开一枚新页签（key 是开签那一刻的身份，见 learn/tabs）
  if (p.type === 'web') return p.url ? { kind: 'web', url: p.url, key: newWebKey() } : null
  // 外部文件：路径就是身份
  if (p.type === 'local') return p.path ? { kind: 'local', path: p.path } : null
  // 工作区文件：两种写法都接（见 wsChipUserRel），落点必须是同一个文件。
  // 落点是**内部文件**页签（ws，挂在它工作区所属的节点上——打开时过目标的组）；
  // 解析不解析看后缀（见 learn/tabs 的 viewOf）；目录没有页签形态——跳到所属节点
  if (p.type === 'ws') {
    if (p.dir) return p.nodeId ? { kind: 'teach', nodeId: p.nodeId } : null
    const rel = p.path ? wsChipUserRel(store, p.path, p.goalId, p.nodeId) : null
    return rel ? wsRefOfRel(store, rel) : null
  }
  // 考试：只有「某一次的副本」能开成页签。attempt 型（拖考试副本进输入框、exam.read
  // 回执里给的）与带 attemptId 的 exam 型是同一个落点；attemptId 必须真在 attempts 里——
  // 放过去只会开出一张「这份试卷已经被删了」的空页签，宁可打不开。
  // 原件（exam 不带 attemptId）返回 null，opener 分流到考试窗口。
  if (p.type === 'exam' || p.type === 'attempt') {
    const exam = findExamFromChip(store, p)
    if (!exam) return null
    const attemptId = p.attemptId ?? (p.type === 'attempt' && exam.attempts.length > 0 ? exam.attempts[exam.attempts.length - 1].id : undefined)
    if (!attemptId) return null
    if (!exam.attempts.some((a) => a.id === attemptId)) return null
    return {
      kind: 'exam',
      nodeId: exam.id,
      attemptId,
    }
  }

  const want = p.path ? normPath(p.path) : null

  /**
   * chip 的 type 是**登记那一刻怎么写的**，不是「该开什么」。
   *
   * 同一份产物可能被写成 doc（导师手里只有节点 id，图省事按文档登记），也可能是 super
   * （资源管理器 / 拖拽出来的）。真正该开哪种页签由节点自己的 kind / viewer 说了算——
   * 这条规则只有一份（learn/nodeTab），所以「点了开出一张空白教学文档」这类事不会再因为
   * 少补一处分支而复发。super 型这里只认它确实指向一份超级文档：否则仍是「宿主 + 名字」，
   * 继续往下按名字找。
   */
  const record = p.nodeId ? getNode(store, p.nodeId) : undefined
  if (record && (p.type === 'doc' || p.type === 'super')) {
    const byKind = tabRefForNode(store, record)
    if (byKind && (p.type === 'doc' || byKind.kind === 'super')) return byKind
  }

  /**
   * 先按带出来的 nodeId 对号：宿主拖出来的 chip 都带，一次查表就够。
   *
   * **这里不再拿路径去核对**：节点内容合并成一个 `.node.json` 之后，正文/大纲/笔记
   * 的路径全都指向同一个文件，路径已经没有区分能力；而且老会话里的 chip 存的是
   * 旧布局的路径（`{节点}.md`），拿它对号只会让一批历史引用点不开。
   * 于是判据换成「nodeId 在 + 那份东西还在」——路径退化成没有 nodeId 时的兜底。
   */
  const node = p.nodeId ? nodeById(store, p.nodeId) : undefined
  if (node) {
    if (p.type === 'doc') return { kind: 'teach', nodeId: node.id }
    if (p.type === 'note' && p.note) {
      const note = notesOf(node).find((n) => n.name === p.note)
      return note ? { kind: 'note', nodeId: note.id } : null
    }
    if (p.type === 'super' && p.name) {
      // 超级文档两种形态都算（老 superdoc 节点 / files 里的 .html + viewer），只此一口径
      const superdoc = getSuperdocsOfDoc(store, node.id).find((s) => s.title === p.name)
      return superdoc ? { kind: 'super', nodeId: superdoc.id } : null
    }
  }

  // 兜底：chip 没带 nodeId，只有一条路径。节点量级几十个，点击时跑一次无所谓
  if (want) {
    const targetGoalId = p.goalId || store.activeGoalId
    const orderedNodes = targetGoalId
      ? [
          ...nodesOf(store).filter((n) => n.goalId === targetGoalId),
          ...nodesOf(store).filter((n) => n.goalId !== targetGoalId),
        ]
      : nodesOf(store)
    for (const n of orderedNodes) {
      const titlePath = nodePathOf(store, n.goalId, n.id)
      const rels = [nodeFilePath(n.goalId, n.id), titlePath]
      // 兼容历史 chip 的「标题路径 + 类型后缀」写法（交付账里常见「根/节点」，老引用可能带 /教学）
      if (p.type === 'doc') rels.push(titlePath + '/教学')
      if (p.type === 'note' && p.note) rels.push(titlePath + '/笔记/' + p.note)
      if (!rels.some((rel) => rel && normPath(rel) === want)) continue
      if (p.type === 'doc') return { kind: 'teach', nodeId: n.id }
      if (p.type === 'note' && p.note) {
        const note = notesOf(n).find((x) => x.name === p.note)
        if (note) return { kind: 'note', nodeId: note.id }
      }
      if (p.type === 'super' && p.name) {
        const superdoc = getSuperdocsOfDoc(store, n.id).find((s) => s.title === p.name)
        if (superdoc) return { kind: 'super', nodeId: superdoc.id }
      }
    }
  }
  return null
}

/**
 * 一颗 payload 能不能定位到真东西：能回 null，不能回一句人话。
 *
 * 与 tabRefFromChip（opener 的打开逻辑）**同源**——这里能过，点击就打得开；
 * chip.build 的生成前校验与 chip.check 的交付前自查都走它，定位规则只写这一份。
 * （exam 原件没有页签形态——opener 对它走考试窗口——所以在这里单独判存在性，
 * 不经过 tabRefFromChip。）
 */
export function chipResolveProblem(store: LearnStore, p: ChipPayload): string | null {
  if (p.type === 'web') {
    if (!p.url) return '缺 url（完整网址）'
    try {
      const u = new URL(p.url)
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'url 只认 http/https'
    } catch {
      return 'url 解析不开（要完整网址，如 https://…）'
    }
    return null
  }
  if (p.type === 'local') return p.path ? null : '缺 path（本地文件的完整绝对路径）'
  if (p.type === 'ws') {
    if (p.dir) return p.nodeId && nodeById(store, p.nodeId) ? null : '目录 chip 要带所属节点的 nodeId'
    return p.path && wsChipUserRel(store, p.path, p.goalId, p.nodeId)
      ? null
      : '工作区文件路径定位不到（path 需为文件路径，如 "workspace/文件.md" 或 "docs/.../workspace/文件.md"）'
  }
  if (p.type === 'exam' || p.type === 'attempt') {
    const exam = findExamFromChip(store, p)
    if (!exam) return '没有这份试卷（examId 要从 exam.read 的回执里抄，或带 attemptId）'
    if (p.type === 'attempt') {
      const attemptId = p.attemptId ?? (exam.attempts.length > 0 ? exam.attempts[exam.attempts.length - 1].id : undefined)
      if (!attemptId) return '这份试卷还没有任何考试记录'
      if (!exam.attempts.some((a: ExamAttempt) => a.id === attemptId)) {
        return '这份试卷里没有这一次考试（attemptId 从 exam.read 的 history 里抄）'
      }
    }
    return null
  }
  return tabRefFromChip(store, p) ? null : '定位不到这份引用（path 要是数据树里的真实文档路径——用 chip.build 生成，不要手写）'
}

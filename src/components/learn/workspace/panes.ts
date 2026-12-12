/*
 * 这个文件负责：从 store + 页签**纯函数地**算出一份文档该显示什么
 * （正文、节点、视图、标题、暂存、试卷副本）。
 *
 * 焦点格与其余每一格走的都是这里的同一套口径：组件里那一份（pane）与
 * 每一格渲染时那一份（renderGroup）都调它——写两遍必然有一处忘了改，
 * 而那种错在界面上是「左格切了源码、右格没跟着变」这类最难看出来的一种。
 */

import type {
  DocView,
  KnowledgeNode,
  LearnStore,
  LearnTab,
  NoteFile,
  SuperDocFile,
  TabRef,
} from '../../../learn/types'
import { docOf, emptyDocs } from '../../../learn/types'
import { draftOf } from '../../../learn/drafts'
import { hasDedicatedFileView, isMediaFile, isPdfFile, tabNodeId, tabTitle, viewOf } from '../../../learn/tabs'
import { groupOf, type DocGroup, type DocWorkspace } from '../../../learn/groups'
import { nodeById } from '../../../learn/v4/view'
import type { Exam, ExamAttempt } from '../../../learn/exam'
import { getNodeOfKind, getNodesByGoal, getParent } from '../../../learn/v4/selectors'
import type { NoteFormat } from '../../../learn/noteFormat'
import type { DocSource } from '../NodeNote'

/**
 * 一片页签对应的那一份正文（暂存区里有未保存的改动就用改动后的那一版）。
 *
 * 与下面 docSource 的判据是同一套口径，抽出来是为了让**常驻的那几片**也能按各自的页签算，
 * 而不是只有当前页签算得出来。本地文件 / 超级文档 / 试卷副本的正文不由节点决定，
 * 调用方各自挡在前面（见 docSource 与 paneOf）。
 */
export function sourceOf(store: LearnStore, tab: LearnTab, node: KnowledgeNode): DocSource | null {
  const staged = draftOf(store.drafts, tab.id)
  if (tab.ref.kind === 'note') {
    const found = noteEntityOf(store, tab.ref)
    if (!found) return null
    return { kind: 'note', note: found.note.name, format: found.note.format, content: staged ?? found.note.content }
  }
  return { kind: 'teaching', content: staged ?? docOf(node, 'teaching') }
}

/**
 * 笔记页签的实体解析：nodeId 是笔记节点 UUID，宿主文档由父边派生。
 */
export function noteEntityOf(
  store: LearnStore,
  ref: { kind: 'note'; nodeId: string },
): { note: NoteFile; host: KnowledgeNode | null; goalId: string } | null {
  const rec = getNodeOfKind(store, ref.nodeId, 'note')
  if (!rec) return null
  const hostRec = getParent(store, rec.id)
  const note: NoteFile = {
    id: rec.id,
    name: rec.title,
    format: (rec.data.format ?? 'markdown') as NoteFormat,
    content: rec.data.content,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    ...(rec.data.summary ? { summary: rec.data.summary } : {}),
  }
  return { note, host: hostRec ? (nodeById(store, hostRec.id) ?? null) : null, goalId: rec.goalId }
}

/**
 * 游离笔记的**代位节点**：页签的周边机制（滚动记忆、卷宗定位、上下文归属）都认
 * 一个节点形状的东西——给它一个最小桩（id 就是笔记自己的 id，goalId 记它属于
 * 哪个目标的池子），注解 / 概念动作这类文档层能力对它是自然缺席（空数组查无）。
 */
function stubNodeOf(note: NoteFile, goalId: string): KnowledgeNode {
  const now = Date.now()
  return {
    id: note.id,
    title: note.name,
    key: note.name.trim().toLowerCase(),
    description: '',
    docs: emptyDocs(),
    notes: [],
    annotations: [],
    status: 'learning',
    origin: 'user',
    goalId,
    createdAt: note.createdAt || now,
    updatedAt: note.updatedAt || now,
  }
}

/**
 * 这份页签指向的正文是不是**空的笔记**。
 *
 * 只看笔记：教学文档空了多半是导师正要往那儿写，那时预览里的「待写」提示比一片空白源码有用。
 * 暂存区里那一份也算数（改了一半又删空的笔记，不该按「从来没写过」处理）。
 * 它决定两件事，见 tabs 的 viewOf 与 DocFloat 的 previewable：默认落到编辑视图、预览按钮置灰。
 */
export function emptyNote(store: LearnStore, tab: LearnTab | null): boolean {
  if (!tab || tab.ref.kind !== 'note') return false
  const found = noteEntityOf(store, tab.ref)
  if (!found) return false
  const staged = draftOf(store.drafts, tab.id)
  return !(staged ?? found.note.content).trim()
}

/** 一格里那份文档的派生值（见 paneInfo） */
export interface DocPaneInfo {
  /** 这一格；格 id 指向一个已经不存在的组时为 undefined */
  group: DocGroup | undefined
  /** 这一格当前显示的页签；空格子为 null */
  tab: LearnTab | null
  node: KnowledgeNode | null
  source: DocSource | null
  superDoc: SuperDocFile | null
  view: DocView
  draft: string | undefined
  title: string
  previewable: boolean
  /** 这一格是一份还没写过的笔记（空的预览没有意义，见 emptyNote） */
  emptyNote: boolean
}

/**
 * 把一格里「当前页签派生出的一切」算出来（正文、节点、视图、标题、暂存…）。
 *
 * 全是纯函数，输入只有 store 与格 id：焦点格与其余几格因此走的是**同一套口径**。
 * 组件里那一份（pane）与每一格渲染时那一份（renderGroup）都调它——写两遍必然有一处忘了改，
 * 而那种错在界面上是「左格切了源码、右格没跟着变」这类最难看出来的一种。
 */
export function paneInfo(
  store: LearnStore,
  docs: DocWorkspace,
  groupId: string,
  examTitle: (examId: string, attemptId: string) => string | undefined,
  /**
   * 强制看这一枚页签，而不是这一格的激活页签。
   *
   * 只有一个用途：副栏形态下右列看的是**副栏自己的激活**（见 workspace/agentPane），
   * 与全局激活分离——左列聊天是全局激活，右列正文是这一枚。两处都走这一个函数，
   * 于是「切页签时正文、视图、标题一起跟着变」的口径不会分家。
   */
  activeOverrideId?: string,
): DocPaneInfo {
  const group = groupOf(docs, groupId)
  const activeId = activeOverrideId ?? group?.active
  const tab = group ? (group.tabs.find((t) => t.id === activeId) ?? null) : null
  // 笔记页签的 node 有两副面孔：绑定的 = 宿主；游离的 = 笔记自己的代位桩（见 noteEntityOf）
  const noteEntity = tab?.ref.kind === 'note' ? noteEntityOf(store, tab.ref) : null
  const nodeId = tab ? tabNodeId(tab.ref) : null
  const node = noteEntity
    ? (noteEntity.host ?? stubNodeOf(noteEntity.note, noteEntity.goalId))
    : nodeId
      ? (nodeById(store, nodeId) ?? null)
      : null
  // 本地文件、超级文档、试卷副本、大纲页都不走这一条：它们的正文不由节点决定
  //（DocSource 的 kind 是 Markdown 世界的类型，混进来会被当成笔记渲染；
  // 大纲页是结构化数据的交互页，渲染层单独接，见 renderGroup 的 outline 分支）
  const source =
    tab &&
    node &&
    tab.ref.kind !== 'local' &&
    tab.ref.kind !== 'super' &&
    tab.ref.kind !== 'exam' &&
    tab.ref.kind !== 'outline' &&
    tab.ref.kind !== 'web' &&
    tab.ref.kind !== 'blank' &&
    tab.ref.kind !== 'draft'
      ? sourceOf(store, tab, node)
      : null
  const empty = emptyNote(store, tab)
  const superRec = tab?.ref.kind === 'super' ? getNodeOfKind(store, tab.ref.nodeId, 'superdoc') : undefined
  const superDoc =
    superRec
      ? ({
          id: superRec.id,
          name: superRec.title,
          html: superRec.data.html,
          createdAt: superRec.createdAt,
          updatedAt: superRec.updatedAt,
        } as SuperDocFile)
      : null
  const dedicatedFileView = !!tab && (
    (tab.ref.kind === 'local' && hasDedicatedFileView(tab.ref.path)) ||
    (tab.ref.kind === 'ws' && hasDedicatedFileView(tab.ref.seg))
  )
  return {
    group,
    tab,
    node,
    source,
    superDoc,
    view: tab ? viewOf(tab, empty) : 'preview',
    draft: draftOf(store.drafts, tab?.id ?? null),
    title: tab ? tabTitle(tab.ref, (id) => nodeById(store, id)?.title, examTitle) : '',
    // 空笔记也能预览（它就是一片空白）：与「这份文件不能预览」是两回事，按钮的说明不一样。
    // 新建文件页签同样不能预览：它还没有类型，也就没有「渲染成什么样」可言（见 learn/tabs 的 viewOf）
    previewable:
      !!tab &&
      tab.ref.kind !== 'web' &&
      tab.ref.kind !== 'blank' &&
      tab.ref.kind !== 'draft' &&
      !empty &&
      !dedicatedFileView &&
      // 纯文本也有只读预览（LocalDoc 按原文渲染）；媒体与专用二进制页除外
      (tab.ref.kind === 'local' ? !isMediaFile(tab.ref.path) : true),
    emptyNote: empty,
  }
}

/**
 * 试卷副本页签指向的那一份：卷子 + 那一次考试（见 ExamCopyView）。
 * 卷子被删了就是一对 null——页签留着，正文里说一句它已经不在了。
 */
/**
 * 这一格要不要画左侧工具条（DocFloat），以及正文盒要不要为它让出 50px 的列。
 *
 * 判据集中在这里，是为了让「画不画工具条」与「让不让位」永远同源——两处各写一遍，
 * 迟早出现一条无主的空列或者工具条压着正文。作者写死的那几种页不画：
 * 媒体视图上没有一颗按钮是有意义的；系统页（设置/用量/日程/用户/终端…）自成体系；
 * 不可预览的文件（PDF 等）严格只读；互动课堂与视频是沉浸式画布。
 */
export function hasDocFloat(dg: DocPaneInfo): boolean {
  const tab = dg.tab
  if (!tab || dg.view === 'media') return false
  const ref = tab.ref
  // PDF 浏览页不画：严格只读（本地文件与工作区文件两条路都可能落到 PDF）
  if (ref.kind === 'local' && isPdfFile(ref.path)) return false
  if (ref.kind === 'ws' && isPdfFile(ref.seg)) return false
  // DOCX 编辑器 / EPUB 浏览器自带工具栏，阅读/编辑切换对它们没有意义
  if (ref.kind === 'local' && hasDedicatedFileView(ref.path)) return false
  if (ref.kind === 'ws' && hasDedicatedFileView(ref.seg)) return false
  return !NO_FLOAT_KINDS.has(ref.kind)
}

/** 不画左侧工具条的页签种类（理由见 hasDocFloat） */
const NO_FLOAT_KINDS: ReadonlySet<TabRef['kind']> = new Set<TabRef['kind']>([
  'web',
  'settings',
  'usage',
  'schedule',
  'guide',
  'mind',
  // 单智能体设置页：它自带页头与七个分页，工具条没有可挂的东西
  'agentProfile',
  'outline',
  // 新建文件页：那一条会压住页头右侧的「保存…」按钮（用户报过）
  'draft',
  // 视频学习页（实验）：大纲/视图切换对播放器没有意义（用户定的）
  'video',
  // 互动课堂：沉浸式独立画布与舞台页面
  'classroom',
  // 智能体页：它就是聊天本身
  'agentTeam',
  // 知识库：应用级双栏阅览台，没有文档式的目录/视图工具
  'knowledge',
  // 赞助者名单页：它是致谢名册
  'sponsors',
  // 用户中心页：个人与账户配置页
  'user',
  // 终端控制台：全屏沉浸式终端界面
  'terminal',
  // Vim 学习页：学习与参考手册
  'vim',
  // 空白页：什么都没有可挂的工具
  'blank',
])

export function examCopyOf(
  store: LearnStore,
  tab: LearnTab | null,
): { exam: Exam | null; attempt: ExamAttempt | null } {
  if (!tab || tab.ref.kind !== 'exam') return { exam: null, attempt: null }
  const rec = getNodeOfKind(store, tab.ref.nodeId, 'exam')
  if (!rec) return { exam: null, attempt: null }
  const attemptId = tab.ref.attemptId
  const host = getParent(store, rec.id)
  const exam: Exam = {
    id: rec.id,
    nodeId: host?.id ?? '',
    goalId: rec.goalId,
    title: rec.title,
    kind: rec.data.examKind,
    level: rec.data.level,
    minutes: rec.data.minutes,
    questions: rec.data.questions,
    attempts: rec.data.attempts,
    createdAt: rec.createdAt,
  }
  return { exam, attempt: rec.data.attempts.find((a) => a.id === attemptId) ?? null }
}

/** 一片页签要渲染的节点与正文；不是 markdown 正文（教/笔记）就没有可常驻的东西 */
export function paneOf(store: LearnStore, tab: LearnTab): { node: KnowledgeNode; source: DocSource } | null {
  if (tab.ref.kind !== 'teach' && tab.ref.kind !== 'note') return null
  if (tab.ref.kind === 'note') {
    const found = noteEntityOf(store, tab.ref)
    if (!found) return null
    const node = found.host ?? stubNodeOf(found.note, found.goalId)
    const source = sourceOf(store, tab, node)
    return source ? { node, source } : null
  }
  const node = nodeById(store, tab.ref.nodeId)
  if (!node) return null
  const source = sourceOf(store, tab, node)
  return source ? { node, source } : null
}

/**
 * 一片教学文档 / 笔记页签**已保存**的那一份正文。
 *
 * 不要用 `paneOf(...).source.content` 代替：`sourceOf` 的口径是「有暂存就用暂存」，
 * 编辑中的页签拿到的其实是未保存的那一版。编辑器用「暂存 vs 已保存」判断
 * 「是不是只差 CRLF 的假改动」；拿暂存当基准会让两者恒等，清理 effect 每轮
 * 都调一次 onChange，正好把编辑路径推成 setState 自激。
 */
export function savedContentOfPane(store: LearnStore, tab: LearnTab, node: KnowledgeNode): string {
  if (tab.ref.kind === 'note') return noteEntityOf(store, tab.ref)?.note.content ?? ''
  if (tab.ref.kind === 'teach') return docOf(node, 'teaching')
  return ''
}

const conceptKeysCache = new WeakMap<KnowledgeNode[], Map<string, Set<string>>>()

/** 同一目标下已存在的节点 key：正文里的学习链接据此分「已创建 / 未创建」 */
export function conceptKeysOf(store: LearnStore, node: KnowledgeNode): Set<string> {
  const goalNodes = getNodesByGoal(store, node.goalId)
  const nodesKey = goalNodes as unknown as KnowledgeNode[]
  let goalMap = conceptKeysCache.get(nodesKey)
  if (!goalMap) {
    goalMap = new Map<string, Set<string>>()
    conceptKeysCache.set(nodesKey, goalMap)
  }
  let cached = goalMap.get(node.goalId)
  if (!cached) {
    cached = new Set(goalNodes.map((n) => n.title.trim().toLowerCase()))
    goalMap.set(node.goalId, cached)
  }
  return cached
}

/** 一片常驻正文：格 + 页签 + 它算出来的节点与正文（见 GroupBodyCtx 的 ResidentPane） */
export interface ResidentDocPane {
  group: string
  tab: LearnTab
  node: KnowledgeNode
  source: DocSource
}

/**
 * 副栏形态下**右列那一枚自己也得进常驻名单**（2026-12-02 用户报的「副栏没渲染文档」）。
 *
 * 常驻名额只认两件事：「每一格的激活页签」（见 learn/groups 的 activeIdsOf）与
 * 「最近显示过的」（见 learn/resident 的 touchRecent）。副栏那一枚两个都不是——左列聊天
 * 才是这一格的全局激活，而「最近显示」是一份内存快照，**重启之后是空的**。于是右列那一枚
 * 没有常驻片：页签条在、左侧工具条在、正文整片空白。
 *
 * 把 paneInfo 已经算好的 node/source 当成一片常驻补进去；已经常驻到它就原样返回
 * （按页签 id 去重，不会画第二份）。
 */
export function withPaneResident(
  groupId: string,
  info: DocPaneInfo,
  panes: readonly ResidentDocPane[],
): readonly ResidentDocPane[] {
  const tab = info.tab
  if (!tab || !info.node || !info.source) return panes
  if (panes.some((p) => p.tab.id === tab.id)) return panes
  return [...panes, { group: groupId, tab, node: info.node, source: info.source }]
}

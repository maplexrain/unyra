import { useCallback, useMemo, useRef } from 'react'
import type { DocView, FileNodeKind, KnowledgeNode, LearnStore, TabRef } from '../../../learn/types'
import { addConversation, markNodeSeenInStore, nodeById, resolveDisplayedConversation, updateWebNode } from '../../../learn/v4/view'
import { normalizeWebInput } from '../../../learn/webUrl'
import { getNodeOfKind, findUpstreamDoc } from '../../../learn/v4/selectors'
import type { NodeKind } from '../../../learn/v4/types'
import type { StructureMap } from '../../../learn/structure'
import { mergeStructure } from '../../../learn/structure'
import { resolveProjectRoot } from '../../../learn/v4/projectView'
import { examAttempted, type Exam } from '../../../learn/exam'
import { examRecordOf, toExam } from '../../../learn/v4/examOps'
import { captureCanvasDelete, type ExplorerUndo } from '../../../learn/undo'
import { ensureFileNodeCopy } from '../../../learn/fileNodeCopy'
import { fileNameFromPath } from '../../../learn/pathAliases'
import { native } from '../../../lib/native'
import type { useAgent } from '../../../learn/useAgent'
import type { useWorkflowStarters } from './useWorkflowStarters'
import type { ExamBridgeApi } from '../../../learn/useExamBridge'
import { t } from '../../../i18n'
import { canvasNodeOps } from './canvasNodeOps'
import { createGoalFile, createGoalTextFile } from '../../../learn/v4/fileOps'
import { EMPTY_DOCX_BASE64 } from '../../../learn/v4/emptyDocx'
import { emptySuperdocHtml } from '../../../learn/superdocFile'
import { emptyLessonXml } from '../../../learn/classroom/xml'
import { createExamFile } from '../../../learn/v4/examFiles'
import type { PalettePreset } from '../structure/canvasTypes'
import {
  fileContentAgentOf,
  fileContentSpecIdOfNode,
  fileContentTaskText,
  getFileContentSpec,
  isFileContentEmpty,
} from '../../../learn/fileContent/specs'
import { sendGroupTask } from '../../../learn/roleWork/groupTask'
import { syncExamFileNode } from '../../../learn/v4/examFileSync'

type AgentApi = ReturnType<typeof useAgent>
type StartersApi = ReturnType<typeof useWorkflowStarters>

/** 删除节点 / 学习目标的确认载荷（与宿主的删除确认流共用一份形状） */
export interface PendingNodeDelete {
  nodeId: string
  title: string
  /** goal = 只接受显式目标 id 的整目标删除；node = 普通文档节点，绝不升级成删目标 */
  kind: 'node' | 'goal'
  count: number
}

/** 结构画布统一通道需要的宿主能力与派生值 */
export interface CanvasChannelDeps {
  store: LearnStore
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  onToast: (msg: string) => void
  openTab: (ref: TabRef, preferredView?: DocView) => void
  exam: ExamBridgeApi
  hasKey: boolean
  providerName: string
  onOpenSettings: () => void
  agent: AgentApi
  /** 正文 learn 链接的统一落点：拓扑卡概念列表也走这一条 */
  openConcept: (parentId: string, term: string, opts?: { hint?: string; at?: string; rewriteLink?: boolean }) => void
  startGenerateClassroom: StartersApi['startGenerateClassroom']
  goalSubtreeSize: (rootOrGoalId: string) => number
  setPendingDelete: (p: PendingNodeDelete | null) => void
  setPendingExamDelete: (e: Exam | null) => void
  setExamDeleteStage: (s: 'warn' | 'final') => void
  /** 撤回栈：画布删除和资源管理器共用同一个 Ctrl+Z */
  pushUndo: (entry: ExplorerUndo) => void
}

/* ---------- 结构画布通道（建 / 删 / 连 / 改名，与 agent 的 api.node 同一条 V4 算子路） ---------- */
export function useCanvasChannel({
  store,
  getLatest,
  set,
  onToast,
  openTab,
  exam,
  hasKey,
  providerName,
  onOpenSettings,
  agent,
  openConcept,
  startGenerateClassroom,
  goalSubtreeSize,
  setPendingDelete,
  setPendingExamDelete,
  setExamDeleteStage,
  pushUndo,
}: CanvasChannelDeps) {
  const generateTeachingDoc = useCallback(
    (targetNode: KnowledgeNode, hint?: string) => {
      if (!hasKey) {
        onToast(t('生成教学文档需要 AI，请先在设置中填写「{0}」的 API Key', providerName))
        onOpenSettings()
        return
      }
      const s = getLatest()
      let convId = resolveDisplayedConversation(s, targetNode.goalId)
      if (!convId) {
        const { store: nextStore, conversation } = addConversation(s, targetNode.goalId)
        set(nextStore)
        convId = conversation.id
      }
      // hint 是发起方的意图上下文（如结构画布的「落地哪条目标项」），跟着这一轮进模型
      agent.autoTeach({ goalId: targetNode.goalId, nodeId: targetNode.id, conversationId: convId }, false, hint)
      onToast(t('已开始为「{0}」生成教学文档', targetNode.title))
    },
    [hasKey, providerName, onToast, onOpenSettings, getLatest, set, agent],
  )

  /**
   * 递给正文区的「生成教学文档」回调——**身份必须稳定**。
   *
   * DocPane / NodeNote / DocBody 都是 memo，且 DocBody 的比较器显式比了这个 prop。
   * 在渲染里现造闭包（`() => generateTeachingDoc(node)`）会让比较恒为不等，
   * 于是每次工作区渲染——包括 Agent 每一跳流式——都把当前正文整棵重渲一遍。
   * 真正的那份实现依赖 agent 等易变对象，注定每轮都是新的；这里用 ref 转发，
   * 只把「稳定的一层壳」交给 props，点下去时读到的仍是最新实现。
   */
  const generateDocRef = useRef(generateTeachingDoc)
  generateDocRef.current = generateTeachingDoc
  const requestGenerateDoc = useCallback(
    (n: KnowledgeNode) => generateDocRef.current(n),
    [],
  )

  /**
   * 结构图变了：整张换上去（v2 只剩坐标表）。什么算「值得留下」由 mergeStructure 判——
   * 坐标表为空、但放了旗 / 选过视图的那份不能当空壳删掉。
   */
  const updateStructure = useCallback(
    (goalId: string, next: StructureMap) => {
      const s = getLatest()
      set({ ...s, structure: mergeStructure(s.structure, goalId, next) })
    },
    [getLatest, set],
  )

  /**
   * 清掉一张卡的新节点标记：只改这个布尔值，不动内容、标题与 updatedAt。
   * 手动点按仍会立即清；自动路径由 StructOverlay 在关闭时批量调用——
   * 浏览期间只要卡片进过可视区域，关窗就算看过了。
   * 创建节点时画布会自动选中它，所以不能把「选中」直接当作用户看过。
   */
  const markNodeSeen = useCallback(
    (nodeUuid: string) => {
      const s = getLatest()
      const next = markNodeSeenInStore(s, nodeUuid)
      if (next !== s) set(next)
    },
    [getLatest, set],
  )

  /**
   * 结构画布拖出一张笔记节点时用：建一份**真实的空笔记**，把名字交回去。
   *
   * 与侧栏的「新建笔记」不同，这里**不打开页签**——用户要的是先在图上有这张卡，
   * 想写的时候点标题再打开。笔记不需要上下文，所以这一步是纯本地的、同步的。
   */
  /*
   * 画布通道（V4）：建 / 删 / 连 / 改名与 agent 的 api.node 走同一条
   * `learn/v4` 算子路（经 bridge 投影回 LearnStore）。画布上不再有任何
   * 「只存在于图里」的状态；删除时顺手把坐标表里那条清掉（别留死键）。
   */
  const ops = useMemo(() => canvasNodeOps({ getLatest, set }), [getLatest, set])

  const dropPositionOf = useCallback(
    (uuid: string) => {
      const s = getLatest()
      if (!s.structure) return
      const structure = { ...s.structure }
      let touched = false
      for (const [gid, map] of Object.entries(structure)) {
        if (!(uuid in map.positions)) continue
        const { [uuid]: _drop, ...rest } = map.positions
        structure[gid] = { ...map, positions: rest }
        touched = true
      }
      if (touched) set({ ...s, structure })
    },
    [getLatest, set],
  )

  /**
   * 从左侧「文件」二级项拖出时**先把真实文件写进 files/**，再建节点。
   *
   * 以前是先落一张空文件卡、让用户再点「创建文件」；用户明确要求拖拽落地即建文件。
   * 这里是异步的（磁盘写入），所以单独一条通道，不改变 onCreateNode 的同步契约。
   */
  const canvasCreateFilePreset = useCallback(
    async (
      preset: PalettePreset,
      under: string | null,
    ): Promise<{ uuid: string; title?: string; toast?: string } | { error: string }> => {
      const s = getLatest()
      const goalId = s.nodes[under ?? '']?.goalId ?? s.activeGoalId ?? ''
      if (!goalId) return { error: t('还没有学习目标，无法建文件') }

      let title = ''
      let url = ''
      let data: Record<string, unknown> = {}
      try {
        if (preset === 'word') {
          title = '未命名.docx'
          const bin = atob(EMPTY_DOCX_BASE64)
          const bytes = new Uint8Array(bin.length)
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
          const made = await createGoalFile(
            s,
            goalId,
            title,
            bytes,
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          )
          if ('error' in made) return { error: made.error }
          title = made.fileName
          url = made.url
          data = { contentEmpty: true }
        } else if (preset === 'exam') {
          title = '未命名试卷'
          const made = await createExamFile(s, goalId, title, {
            examKind: 'quiz',
            level: 'medium',
            minutes: 0,
            questions: [],
          })
          if ('error' in made) return { error: made.error }
          // 卷子的真实文件名带短尾防重名，但卡片标题保持人话；路径行会显示实际 .exam.xml
          title = '未命名试卷'
          url = made.url
          data = {
            viewer: 'exam',
            exam: { examKind: 'quiz', level: 'medium', minutes: 0, questions: [], attempts: [] },
            viewerMeta: { questions: 0, attempts: 0, examKind: 'quiz', level: 'medium', minutes: 0 },
          }
        } else {
          const spec =
            preset === 'superdoc'
              ? { title: '新超级文档', file: '新超级文档.html', mime: 'text/html;charset=utf-8', content: '' }
              : preset === 'classroom'
                ? { title: '新课堂', file: '新课堂.lesson.xml', mime: 'application/xml', content: '' }
                : preset === 'markdown'
                  ? { title: '未命名.md', file: '未命名.md', mime: 'text/markdown;charset=utf-8', content: '' }
                  : preset === 'tex'
                    ? { title: '未命名.tex', file: '未命名.tex', mime: 'text/x-tex;charset=utf-8', content: '' }
                    : { title: '未命名.txt', file: '未命名.txt', mime: 'text/plain;charset=utf-8', content: '' }
          const content =
            preset === 'superdoc'
              ? emptySuperdocHtml(spec.title)
              : preset === 'classroom'
                ? emptyLessonXml(spec.title)
                : spec.content
          const made = await createGoalTextFile(s, goalId, spec.file, content, spec.mime)
          if ('error' in made) return { error: made.error }
          title = made.fileName
          url = made.url
          if (preset === 'superdoc') {
            // 空壳正文只有 <head> + 空 <body>，不能把整段 HTML 长度当成内容字数
            data = { viewer: 'superdoc', viewerMeta: { chars: 0 } }
          } else if (preset === 'classroom') {
            data = { viewer: 'classroom', viewerMeta: { scenes: 0 } }
          } else {
            // 普通文本 / Word 的空壳：卡面据此显示「内容生成」；写入正文后置 false
            data = { contentEmpty: content.trim().length === 0 }
          }
        }
      } catch (err) {
        console.error('创建预设文件失败', err)
        return { error: t('创建文件失败') }
      }

      const created = ops.create('file', under, {
        title,
        data: {
          fileKind: 'local',
          url,
          pathBound: true,
          manualPath: false,
          ...data,
        },
      })
      if ('error' in created) return { error: created.error }
      return {
        uuid: created.uuid,
        title: created.title,
        toast: t('已创建文件「{0}」', created.title || title),
      }
    },
    [getLatest, ops],
  )

  const canvasCreateNode = useCallback(
    (kind: NodeKind, under: string | null, _pos?: { x: number; y: number }, extra?: Record<string, unknown>) =>
      ops.create(kind, under, extra),
    [ops],
  )

  /**
   * 画布垃圾桶是**用户的**删除通道，与服务那条 agent 通道共用同一套「删谁只删谁」：
   * 大纲卡删除 = 清空计划（文档与下级文档都在）；试卷卡走**用户自己的两档确认**
   * （与试卷列表同一条路：列出连带删掉什么 → 二次确认 → 可撤回），正在考的先挡下；
   * 其余走统一服务（文档只删自己，下游断线成游离）。
   */
  const canvasDeleteNode = useCallback(
    (uuid: string) => {
      const latest = getLatest()
      const rec = examRecordOf(latest, uuid)
      const target = rec ? toExam(latest, rec) : null
      if (target) {
        if (exam.live && exam.live.examId === uuid) {
          onToast(t('有一场考试正在进行，先把它考完或放弃'))
          return { ok: true as const }
        }
        setPendingExamDelete(target)
        setExamDeleteStage(examAttempted(target) ? 'warn' : 'final')
        return { ok: true as const }
      }
      // 节点优先：id 撞上目标时也不能把「删这张卡」升级成「删整门课」
      const goal = getLatest().nodes[uuid] ? undefined : getLatest().goals.find((g) => g.id === uuid)
      if (goal) {
        const node = goal.rootNodeId ? nodeById(getLatest(), goal.rootNodeId) : null
        const title = goal.title || goal.question || node?.title || uuid
        setPendingDelete({ nodeId: goal.id, title, kind: 'goal', count: goalSubtreeSize(goal.id) })
        return { ok: true as const }
      }
      // 先按删除前那一刻备货；算子真的删成功后才入栈，避免「删失败但撤回栈里多一条」
      const entry = captureCanvasDelete(getLatest(), uuid)
      const r = ops.delete(uuid)
      if ('ok' in r && r.ok) {
        if (entry) pushUndo(entry)
        dropPositionOf(uuid)
      }
      return r
    },
    [getLatest, ops, dropPositionOf, onToast, exam.live, setPendingExamDelete, setExamDeleteStage, setPendingDelete, goalSubtreeSize, pushUndo],
  )

  const canvasConnect = useCallback(
    (fromUuid: string, toUuid: string) => ops.connect(fromUuid, toUuid),
    [ops],
  )

  const canvasDisconnect = useCallback(
    (fromUuid: string, toUuid: string) => ops.disconnect(fromUuid, toUuid),
    [ops],
  )

  const canvasAddToGroup = useCallback(
    (groupUuid: string, memberUuid: string) => {
      const r = ops.addToGroup(groupUuid, memberUuid)
      if ('error' in r) onToast(r.error)
      return r
    },
    [ops, onToast],
  )

  const canvasRemoveFromGroup = useCallback(
    (groupUuid: string, memberUuid: string) => {
      const r = ops.removeFromGroup(groupUuid, memberUuid)
      if ('error' in r) onToast(r.error)
      return r
    },
    [ops, onToast],
  )

  const canvasRenameNote = useCallback(
    (noteUuid: string, to: string) => ops.renameNote(noteUuid, to),
    [ops],
  )

  /**
   * 在节点下挂一份带标题的空文档（统一通道）：create 的同目标去重让同一标题
   * 永远指向同一份实体；只建实体不写正文——正文由「生成文档」交给 AI。
   */
  const createChildDoc = useCallback(
    (ownerNodeId: string, title: string): string | null =>
      ops.createChildDoc(ownerNodeId, title),
    [ops],
  )

  /** 空文档卡上的「生成文档」：复用正文区那颗按钮同一条路径；hint 为画布侧的意图 */
  const generateDocForNode = useCallback(
    (nodeId: string, hint?: string) => {
      const n = nodeById(getLatest(), nodeId)
      if (n) generateDocRef.current(n, hint)
    },
    [getLatest],
  )

  /**
   * 文件空壳的「内容生成」：不本地拼内容，直接把任务**发到群聊**并 @ 对应 agent。
   * agent 先查说明库（fileSpec.get），再写回**同一个文件**；role 拿不到详情时会
   * 顺着 api.work 派给 work，不在画布侧做第二套生成器。
   */
  const generateFileContent = useCallback(
    (nodeUuid: string) => {
      if (!hasKey) {
        onToast(t('内容生成需要 AI，请先在设置中填写「{0}」的 API Key', providerName))
        onOpenSettings()
        return
      }
      const s = getLatest()
      const node = getNodeOfKind(s, nodeUuid, 'file')
      if (!node) {
        onToast(t('这个文件节点已经不在了'))
        return
      }
      const specId = fileContentSpecIdOfNode(node)
      const spec = specId ? getFileContentSpec(specId) : null
      if (!specId || !spec) {
        onToast(t('这类文件还没有内容生成说明，先手动编辑或换一种文件'))
        return
      }
      if (!isFileContentEmpty(node)) {
        onToast(t('这个文件已经有内容了，不需要再生成'))
        return
      }
      const role = fileContentAgentOf(specId)
      // 把最近的真文档祖先一并带上，agent 不必从课堂/文件壳的 parentId 猜来源。
      const sourceDoc = findUpstreamDoc(s, node.id)
      const prompt = fileContentTaskText(specId, node.id, node.data.url, sourceDoc?.id)
      const sent = sendGroupTask({
        store: s,
        set,
        goalId: node.goalId,
        role,
        text: prompt,
      })
      if (!sent) {
        onToast(t('这条内容生成任务没能发到群聊，请重试'))
        return
      }
      onToast(t('已把「{0}」的内容生成任务发到群聊，@{1}', spec.label, sent.roleName))
    },
    [getLatest, hasKey, onOpenSettings, onToast, providerName, set],
  )

  const syncExamFile = useCallback(
    async (nodeUuid: string): Promise<LearnStore | null> => {
      const r = await syncExamFileNode(getLatest(), nodeUuid)
      if (!r.ok) {
        onToast(t('试卷解析失败：{0}', r.error))
        return null
      }
      if (r.changed) set(r.store)
      return r.store
    },
    [getLatest, onToast, set],
  )

  /** 画布统一通道（一个稳定对象：OutlinePane 按 referential equality 冻结比较） */
  const canvasChannel = useMemo(
    () => ({
      onCreateNode: canvasCreateNode,
      onCreateFilePreset: canvasCreateFilePreset,
      onDeleteNode: canvasDeleteNode,
      onConnect: canvasConnect,
      onDisconnect: canvasDisconnect,
      onAddToGroup: canvasAddToGroup,
      onRemoveFromGroup: canvasRemoveFromGroup,
      onReorderGroupMember: (groupId: string, memberId: string, toIndex: number) =>
        ops.reorderGroupMember(groupId, memberId, toIndex),
      onCreateChildDoc: createChildDoc,
      onRenameNote: canvasRenameNote,
      onRenameNode: (nodeId: string, title: string) => ops.renameNode(nodeId, title),
      onGenerateDoc: generateDocForNode,
      // 拓扑文档卡正文下方的 learn 列表：与正文里的链接同一条落点，固定挂这张卡
      onLearnConcept: (nodeId: string, term: string, hint?: string, at?: string) =>
        openConcept(nodeId, term, { hint, at, rewriteLink: false }),
      onGenerateFileContent: generateFileContent,
      onSyncExamFile: syncExamFile,
      // 视频卡的绑定 / 打开：绑定走节点的 editContent（与 agent 动手是同一条路），打开走 openTab 的组联动
      onBindVideo: (nodeUuid: string, videoId: string | null) => ops.bindVideo(nodeUuid, videoId),
      // 项目卡的路径声明：同样走节点对象的 editContent（与 agent 同一条路），拼法由路径
      // 自己说（盘符 / / 开头 = 绝对）。保存成功后把**还不存在的目录**建出来——相对路径
      // 第一次用最常见的场景就是新建一个项目目录；解析不出根（如数据根未就绪）时跳过，
      // 第一次读写时主进程会把原因讲清楚。
      onSetProjectPath: async (nodeUuid: string, path: string) => {
        const r = ops.setProjectPath(nodeUuid, path)
        if ('error' in r) return r
        const rec = getNodeOfKind(getLatest(), nodeUuid, 'directory')
        const entity = rec ? { ...rec.data, id: rec.id, title: rec.title, goalId: rec.goalId } : null
        const root = entity ? resolveProjectRoot(getLatest(), entity as never) : null
        if (root) {
          try {
            await native().projectFs({ op: 'mkdir', roots: [root], path: root })
          } catch {
            // 建不出来不阻断保存：卡上与第一次读写时都会有清楚的说法
          }
        }
        return r
      },
      // 点项目卡目录树里的一个文件：本地文件页签打开（TabRef.local 认磁盘绝对路径）
      onOpenProjectFile: (absPath: string) => {
        const name = absPath.split(/[\\/]/).pop() || absPath
        openTab({ kind: 'local', path: absPath, title: name })
      },
      onBindFile: (nodeUuid: string, patch: { fileKind?: FileNodeKind; url?: string; title?: string; pathBound?: boolean; manualPath?: boolean }) =>
        ops.bindFile(nodeUuid, patch),
      onMarkNodeSeen: markNodeSeen,
      /*
       * 待绑定的网页卡（从顶部节点列表拖出来的那张）把地址写进节点：只写这一次，
       * 之后 validateUpdate 就锁死了。地址归一与文件节点同一套口径（normalizeWebInput）。
       */
      onBindWebUrl: (nodeUuid: string, raw: string) => {
        const url = normalizeWebInput(raw)
        if (!url) return { error: t('这不是一个有效地址：要 http(s) 链接') }
        const r = updateWebNode(store, nodeUuid, { url })
        if ('error' in r) return { error: r.error }
        set(r.store)
        onToast(t('网页卡已绑定：打开它就会补上标题、logo 与截图'))
        return { ok: true as const }
      },
      onOpenFileNode: (nodeUuid: string) => {
        /*
         * 网页卡（kind:'web'）单独一支：它没有「绑定文件」这回事，url 就长在节点上。
         * 用 fileNodeId 接上（而不是 cacheNodeId）——从画布点开的就是「节点的这一页」，
         * tabKey 因此是 `w:fn:<id>`：同一张卡点两次会复用同一枚页签。
         */
        const webEntity = getNodeOfKind(store, nodeUuid, 'web')
        if (webEntity) {
          // 待绑定（还没有地址）：别开一张空页，把话说明白
          if (!webEntity.data.url) {
            onToast(t('这张网页卡还没地址：先在卡上把地址填上'))
            return
          }
          openTab({
            kind: 'web',
            url: webEntity.data.url,
            key: 'fn_' + webEntity.id,
            fileNodeId: webEntity.id,
            goalId: webEntity.goalId,
          })
          return
        }
        const liveStore = getLatest()
        const fileEntity = getNodeOfKind(liveStore, nodeUuid, 'file')
        if (!fileEntity) {
          onToast(t('这个文件节点已经不在了'))
          return
        }
        if (!fileEntity.data.url) {
          onToast(t('该文件节点尚未绑定文件或网址'))
          return
        }
        /*
         * 手动拖出来的文件卡：点标题打开这一刻才把路径“确认”成绑定态。
         * 先置 true 再打开，界面上输入框会收起；路径若失效，下面的打开/校验失败
         * 仍会让卡面重新露出可编辑输入框。
         */
        if (fileEntity.data.pathBound !== true) {
          const marked = ops.bindFile(nodeUuid, { pathBound: true })
          if ('error' in marked) {
            onToast(marked.error)
            return
          }
        }
        if (fileEntity.data.fileKind === 'web') {
          openTab({
            kind: 'web',
            url: fileEntity.data.url,
            key: 'fn_' + fileEntity.id,
            fileNodeId: fileEntity.id,
            goalId: fileEntity.goalId,
          })
          return
        }
        // 试卷文件节点：标题打开源 .exam.xml；作答从卡面「考试」按钮进入考试窗口
        // 打开前确认副本真的在 goals/{id}/files 或所指工作区：旧节点可能只写了卡没复制
        const latestStore = getLatest()
        const latestFile = getNodeOfKind(latestStore, nodeUuid, 'file') ?? fileEntity
        const fileNameFromUrl = fileNameFromPath(latestFile.data.url)
        void (async () => {
          const copy = await ensureFileNodeCopy(latestStore, latestFile)
          if ('error' in copy) {
            onToast(copy.error)
            return
          }
          if (copy.store !== latestStore) set(copy.store)
          if (latestFile.data.viewer === 'superdoc' || latestFile.data.viewer === 'classroom') {
            openTab({
              kind: latestFile.data.viewer === 'superdoc' ? 'super' : 'classroom',
              nodeId: latestFile.id,
              goalId: latestFile.goalId,
            })
            return
          }
          // 试卷与普通文件（含 HTML）：标题打开源文件；考试从卡面按钮进
          openTab({
            kind: 'local',
            path: copy.absPath,
            title: latestFile.title || fileNameFromUrl,
            fileNodeId: latestFile.id,
            goalId: latestFile.goalId,
          })
        })()
      },
      onOpenVideo: (videoId: string) => openTab({ kind: 'video', videoId }),
      onOpenClassroom: (classroomId: string) => {
        openTab({
          kind: 'classroom',
          nodeId: classroomId,
          goalId: store.activeGoalId ?? undefined,
        })
      },
      onOpenVideoNode: (videoNodeUuid: string) => {
        const vNode = getNodeOfKind(store, videoNodeUuid, 'video')
        if (!vNode) {
          onToast(t('这个视频节点已经不在了'))
          return
        }
        openTab({
          kind: 'video',
          nodeId: vNode.id,
          videoId: vNode.data.videoId ?? undefined,
          goalId: vNode.goalId,
        })
      },
      onUpdateVideoNode: (nodeUuid: string, patch: { input?: string; title?: string; titleCustomized?: boolean }) =>
        ops.updateVideoNode(nodeUuid, patch),
      onGenerateClassroom: (classroomUuid: string) => startGenerateClassroom(classroomUuid),
    }),
    [canvasCreateNode, canvasCreateFilePreset, canvasDeleteNode, canvasConnect, canvasDisconnect, createChildDoc, canvasRenameNote, generateDocForNode, generateFileContent, syncExamFile, startGenerateClassroom, markNodeSeen, ops, openTab, getLatest, set, store, onToast, openConcept],
  )

  return { requestGenerateDoc, updateStructure, canvasChannel }
}

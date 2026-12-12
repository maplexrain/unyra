import { useCallback, useMemo, useRef } from 'react'
import type { DocView, FileNodeKind, KnowledgeNode, LearnStore, TabRef } from '../../../learn/types'
import { addConversation, markNodeSeenInStore, nodeById, normalizeKey, resolveDisplayedConversation, outlineByMember, noteById, writeNoteSummary, updateWebNode } from '../../../learn/v4/view'
import { normalizeWebInput } from '../../../learn/webUrl'
import { outlineUuid as outlineUuidOf } from '../../../learn/outlineId'
import { getNodeOfKind, getParent } from '../../../learn/v4/selectors'
import type { NodeKind } from '../../../learn/v4/types'
import { generateNoteSummary } from '../../../learn/noteSummary'
import type { StructureMap } from '../../../learn/structure'
import { resolveProjectRoot } from '../../../learn/v4/projectView'
import { examAttempted, type Exam } from '../../../learn/exam'
import { captureCanvasDelete, type ExplorerUndo } from '../../../learn/undo'
import { ensureFileNodeCopy } from '../../../learn/fileNodeCopy'
import { fileNameFromPath } from '../../../learn/pathAliases'
import { native } from '../../../lib/native'
import type { useAgent } from '../../../learn/useAgent'
import type { useWorkflowStarters } from './useWorkflowStarters'
import type { ExamBridgeApi } from '../../../learn/useExamBridge'
import { t } from '../../../i18n'
import { canvasNodeOps } from './canvasNodeOps'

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
  startPrereqOutline: StartersApi['startPrereqOutline']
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
  startPrereqOutline,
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
   * 结构图变了：整张换上去（v2 只剩坐标表）。空表不留在 store 里——
   * `structure.json` 的空壳没有意义，读盘那一侧按「空 = 还没拖过」处理。
   */
  const updateStructure = useCallback(
    (goalId: string, next: StructureMap) => {
      const s = getLatest()
      const structure = { ...(s.structure ?? {}) }
      // 坐标可以为空，但 viewMode / treeRootId / layoutMode 是视图选择，必须留下来
      if (Object.keys(next.positions).length || next.viewMode || next.treeRootId || next.layoutMode) structure[goalId] = next
      else delete structure[goalId]
      set({ ...s, structure: Object.keys(structure).length ? structure : undefined })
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
      const rec = getNodeOfKind(getLatest(), uuid, 'exam')
      const target = rec
        ? ({ id: rec.id, nodeId: getParent(getLatest(), rec.id)?.id ?? '', goalId: rec.goalId, title: rec.title, ...rec.data, createdAt: rec.createdAt } as never)
        : null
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
    (fromUuid: string, toUuid: string, portKey?: string) => ops.connect(fromUuid, toUuid, portKey),
    [ops],
  )

  const canvasDisconnect = useCallback(
    (fromUuid: string, toUuid: string) => ops.disconnect(fromUuid, toUuid),
    [ops],
  )

  /** 归纳卡：拖入 / 行尾移出。只改引用，不动层级与被归纳节点的连线。 */
  const canvasAddToGroup = useCallback(
    (groupUuid: string, memberUuid: string) => ops.addToGroup(groupUuid, memberUuid),
    [ops],
  )

  const canvasRemoveFromGroup = useCallback(
    (groupUuid: string, memberUuid: string) => ops.removeFromGroup(groupUuid, memberUuid),
    [ops],
  )

  const canvasRenameNote = useCallback(
    (noteUuid: string, to: string) => ops.renameNote(noteUuid, to),
    [ops],
  )

  const canvasAddOutlineEntry = useCallback(
    (outlineUuid: string, title: string) => {
      const r = ops.addOutlineEntry(outlineUuid, title)
      if ('error' in r) onToast(r.error)
      else onToast(t('已添加目标项「{0}」', title))
    },
    [ops, onToast],
  )

  const canvasRenameOutlineEntry = useCallback(
    (outlineUuid: string, slotKey: string, nextTitle: string) => {
      const trimmed = nextTitle.trim()
      if (!trimmed) return
      const r = ops.renameOutlineEntry(outlineUuid, slotKey, trimmed)
      if ('error' in r) {
        onToast(r.error)
        return
      }
      onToast(t('已将目标项重命名为「{0}」', trimmed))
    },
    [ops, onToast],
  )

  const canvasDeleteOutlineEntry = useCallback(
    (outlineUuid: string, slotKey: string) => {
      const entry = nodeById(getLatest(), outlineUuid.slice(2))?.outline?.children.find(
        (c) => c.key === slotKey || normalizeKey(c.title) === slotKey || c.title === slotKey,
      )
      const r = ops.deleteOutlineEntry(outlineUuid, slotKey)
      if ('error' in r) {
        onToast(r.error)
        return
      }
      onToast(t('已删除目标项「{0}」', entry?.title ?? slotKey))
    },
    [ops, getLatest, onToast],
  )

  /**
   * 在目标项上挂一份带标题的空文档（统一通道）：create 的同目标去重让同一标题
   * 永远指向同一份实体；只建实体不写正文——正文由「生成文档」交给 AI。
   */
  const createChildDoc = useCallback(
    (ownerNodeId: string, title: string, portKey?: string): string | null =>
      ops.createChildDoc(ownerNodeId, title, portKey),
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
   * 「生成大纲导读」（**大纲卡**右键菜单——导读生在大纲本体上，不是教学文档上）：
   * 给已经写成的大纲补一段对它本身的讲解（guide，只写导读、不动 intro 与 children）。
   * 规矩在「大纲导读」提示词模块里；只读的导读页签**当场打开**——生成过程中它跟着
   * 写入更新，跑完就能看到。指名 = 右键的那一张卡（文档 uuid 或 o: 大纲 uuid 都认）。
   */
  const startOutlineGuide = useCallback(
    (nodeId?: string) => {
      if (!hasKey) {
        onToast(t('生成大纲导读需要 AI，请先在设置中填写「{0}」的 API Key', providerName))
        onOpenSettings()
        return
      }
      if (!nodeId) return
      const s = getLatest()
      const outlineTarget = nodeId.startsWith('o:') ? nodeId : nodeById(s, nodeId) ? 'o:' + nodeId : null
      if (!outlineTarget) {
        onToast(t('没有找到这份大纲'))
        return
      }
      const found = outlineByMember(s, outlineTarget)
      if (!found) {
        onToast(t('没有找到这份大纲'))
        return
      }
      const outline = found.kind === 'attached' ? found.outline : found.entity
      if (!outline || (!outline.intro.trim() && !outline.children.length)) {
        onToast(t('这份大纲还没有内容，先生成大纲再写导读'))
        return
      }
      const title = found.kind === 'attached' ? found.doc.title : found.entity.title
      agent.runWorkflow('outline-guide', {
        ...(found.kind === 'attached' ? { nodeId: found.docId } : {}),
        params: { target: found.uuid },
      })
      openTab(
        found.kind === 'attached'
          ? { kind: 'guide', nodeId: outlineUuidOf(found.docId) }
          : { kind: 'guide', nodeId: found.entity.id, goalId: found.entity.goalId },
      )
      onToast(t('已请导师撰写「{0}」的大纲导读', title))
    },
    [hasKey, providerName, onToast, onOpenSettings, getLatest, agent, openTab],
  )

  /** 打开一份大纲已有的导读页签（大纲卡右键菜单的「大纲导读」）；没有导读时说明一句 */
  const openOutlineGuide = useCallback(
    (outlineUuid: string) => {
      const found = outlineByMember(getLatest(), outlineUuid)
      if (!found) {
        onToast(t('没有找到这份大纲'))
        return
      }
      const guide = found.kind === 'attached' ? found.outline?.guide : found.entity.guide
      if (!guide) {
        onToast(t('这份大纲还没有导读——在它的大纲卡右键「生成大纲导读」补一份'))
        return
      }
      openTab(
        found.kind === 'attached'
          ? { kind: 'guide', nodeId: outlineUuidOf(found.docId) }
          : { kind: 'guide', nodeId: found.entity.id, goalId: found.entity.goalId },
      )
    },
    [getLatest, onToast, openTab],
  )

  /**
   * 「生成总结」（笔记卡右键菜单）：一份笔记的 ≤200 字内容总结，落在笔记卡的卡面上。
   * 刻意不走导师对话——这是一次请求就答得完的活（内部一次性补全，见 learn/noteSummary）；
   * 生成完原位落 NoteFile.summary，卡片随 store 更新。
   */
  const startNoteSummary = useCallback(
    (noteId: string) => {
      const note = noteById(getLatest(), noteId)
      if (!note) {
        onToast(t('这份笔记已经不在了'))
        return
      }
      if (!note.content.trim()) {
        onToast(t('这份笔记还是空的，没有可总结的内容'))
        return
      }
      if (!hasKey) {
        onToast(t('生成总结需要 AI，请先在设置中填写「{0}」的 API Key', providerName))
        onOpenSettings()
        return
      }
      onToast(t('正在总结「{0}」…', note.name))
      void generateNoteSummary({ title: note.name, content: note.content })
        .then((summary) => {
          const next = writeNoteSummary(getLatest(), noteId, summary)
          if (!next) {
            onToast(t('这份笔记已经不在了'))
            return
          }
          set(next)
          onToast(t('「{0}」的总结已生成', note.name))
        })
        .catch((err: unknown) => {
          onToast(err instanceof Error ? err.message : t('总结生成失败，稍后再试'))
        })
    },
    [getLatest, set, onToast, hasKey, providerName, onOpenSettings],
  )

  /** 画布统一通道（一个稳定对象：OutlinePane 按 referential equality 冻结比较） */
  const canvasChannel = useMemo(
    () => ({
      onCreateNode: canvasCreateNode,
      onDeleteNode: canvasDeleteNode,
      onConnect: canvasConnect,
      onDisconnect: canvasDisconnect,
      onAddToGroup: canvasAddToGroup,
      onRemoveFromGroup: canvasRemoveFromGroup,
      onCreateChildDoc: createChildDoc,
      onRenameNote: canvasRenameNote,
      onAddOutlineEntry: canvasAddOutlineEntry,
      onDeleteOutlineEntry: canvasDeleteOutlineEntry,
      onRenameOutlineEntry: canvasRenameOutlineEntry,
      onGenerateDoc: generateDocForNode,
      onGenerateOutline: (docUuid: string) => startPrereqOutline(docUuid),
      onGenerateOutlineGuide: startOutlineGuide,
      onOpenOutlineGuide: openOutlineGuide,
      onGenerateNoteSummary: startNoteSummary,
      // 视频卡的绑定 / 打开：绑定走节点的 editContent（与 agent 动手是同一条路），打开走 openTab 的组联动
      onBindVideo: (nodeUuid: string, videoId: string | null) => ops.bindVideo(nodeUuid, videoId),
      // 项目卡的路径声明：同样走节点对象的 editContent（与 agent 同一条路），拼法由路径
      // 自己说（盘符 / / 开头 = 绝对）。保存成功后把**还不存在的目录**建出来——相对路径
      // 第一次用最常见的场景就是新建一个项目目录；解析不出根（如数据根未就绪）时跳过，
      // 第一次读写时主进程会把原因讲清楚。
      onSetProjectPath: async (nodeUuid: string, path: string) => {
        const r = ops.setProjectPath(nodeUuid, path)
        if ('error' in r) return r
        const rec = getNodeOfKind(getLatest(), nodeUuid, 'project')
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
        const fileEntity = getNodeOfKind(store, nodeUuid, 'file')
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
    [canvasCreateNode, canvasDeleteNode, canvasConnect, canvasDisconnect, canvasAddToGroup, canvasRemoveFromGroup, createChildDoc, canvasRenameNote, canvasAddOutlineEntry, canvasRenameOutlineEntry, canvasDeleteOutlineEntry, generateDocForNode, startPrereqOutline, startGenerateClassroom, startOutlineGuide, openOutlineGuide, startNoteSummary, markNodeSeen, ops, openTab, getLatest, set, store, onToast],
  )

  return { requestGenerateDoc, updateStructure, canvasChannel }
}

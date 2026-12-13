/*
 * 这个文件负责：一切「把一件事交给导师的工作流去跑」的启动按钮——
 * 出卷、补判分、超级实验室、浏览器操作、大纲，以及设置里工作流列表的
 * 直接运行 / 删除。外加学习状态里两个纯本地的小动作
 * （改自评、删错误记忆），它们与工作流共享「作用于哪个节点」的同一套收参口径：
 * 可省的 nodeId 一律「省 = 当前节点，指名 = 右键的那一个」。
 *
 * 没配 Key 的统一口径也在这里：拦下、说明、顺手打开设置——每个入口自己再写一遍
 * 迟早有一处忘了。
 */

import { useCallback, useMemo } from 'react'
import type { KnowledgeNode, LearnStore } from '../../../learn/types'
import { nodeById } from '../../../learn/v4/view'
import { getNode, getSuperdocsOfDoc, superdocCharsOf, findUpstreamDoc } from '../../../learn/v4/selectors'
import { listWorkflowRows, removeWorkflow, type WorkflowRow } from '../../../learn/workflows'
import { examNeedingWork } from './examTools'
import type { useAgent } from '../../../learn/useAgent'
import { t } from '../../../i18n'

type AgentApi = ReturnType<typeof useAgent>

/** 工作流启动器需要的宿主能力与现成的派生值 */
export interface WorkflowStartersDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  onToast: (msg: string) => void
  onOpenSettings: () => void
  agent: AgentApi
  hasKey: boolean
  providerName: string
  /** 当前节点 / 目标：可省的 nodeId 的默认值，工作流列表的裁剪基准 */
  activeNode: KnowledgeNode | null
  activeNodeId: string | null
  activeGoal: LearnStore['goals'][number] | null
  activeGoalId: string | null
  store: LearnStore
  setCreating: (v: boolean) => void
}

/**
 * 导师工作流的启动器集合。
 * 返回的动作被三处消费：资源管理器右键菜单、文档区悬浮组、对话栏的斜杠命令与更多菜单。
 */
export function useWorkflowStarters(deps: WorkflowStartersDeps) {
  const {
    getLatest,
    set,
    onToast,
    onOpenSettings,
    agent,
    hasKey,
    providerName,
    activeNode,
    activeNodeId,
    activeGoal,
    activeGoalId,
    store,
    setCreating,
  } = deps

  /** 浏览器操作：交给导师用内置浏览器代办（看=截图、输入=模拟鼠标键盘），低档推理走快流程 */
  const startBrowserUse = useCallback((nodeId?: string) => {
    // 指名的节点（keepalive 的页签面板）优先；缺省 = 当前节点
    const named = nodeId ? nodeById(getLatest(), nodeId) : null
    const nid = named?.id ?? activeNodeId ?? activeGoal?.rootNodeId ?? null
    if (!nid) return
    if (!hasKey) {
      onToast(t('浏览器操作要先在设置中填写「{0}」的 API Key', providerName))
      onOpenSettings()
      return
    }
    agent.runWorkflow('browser-use', { nodeId: nid, params: { target: nid } })
  }, [activeGoal, activeNodeId, agent, getLatest, hasKey, onToast, onOpenSettings, providerName])

  /**
   * 新增一份试卷：**不先问类型与难度**，直接跑内置工作流「出卷」——导师会自己 ask 用户
   * （类型 / 难度由它问、时限由它按题量与难度估，见 learn/workflows 的 EXAM_INSTRUCTION）。
   */
  const newExam = (nodeId?: string) => {
    // 可省的 nodeId：文档区那几块 tip 说的是「当前节点」，资源管理器的右键菜单说的是
    // 「我右击的那一个」——后者必须指名，否则在 A 上右键、卷子出到 B 上去了
    const target = nodeId ? nodeById(getLatest(), nodeId) : activeNode
    if (!target) return
    if (!hasKey) {
      onToast(t('出题需要 AI，请先在设置中填写「{0}」的 API Key', providerName))
      onOpenSettings()
      return
    }
    if (examNeedingWork(getLatest(), target.id)) {
      onToast(t('有一次考试还没判分、或还没写错题讲解，先让导师把它收尾'))
      return
    }
    setCreating(false)
    // 交付边界随指令钉一遍：这是「往目标文档下面出一份卷」的轮次，不是建树。
    // 画布上有空壳时 api.node.create 会原位复用（同 id 吸收），没有就现建——两条路都是它。
    agent.runWorkflow('exam', { nodeId: target.id, params: { target: target.id } })
  }

  /**
   * 手动重跑「判分 + 讲解」：导师中途断了、或当时没配 Key，都靠它补。
   * 收 nodeId 与 examId：入口在资源管理器的试卷行右键菜单里，那里说的是**某一份**卷子——
   * examId 随工作流实参带出去，钉住这一轮的阅卷对象（同一节点多份卷子等着收尾时，
   * 不带它就会全落到「最新」那份上，右键 A 判了 B）。
   */
  const requestGrading = (nodeId?: string, examId?: string) => {
    const target = nodeId ? nodeById(getLatest(), nodeId) : activeNode
    if (!target) return
    if (!hasKey) {
      onToast(t('判分与讲解需要 AI，请先在设置中填写「{0}」的 API Key', providerName))
      onOpenSettings()
      return
    }
    if (!examNeedingWork(getLatest(), target.id)) {
      onToast(t('这个节点没有等着判分或讲解的考试'))
      return
    }
    agent.runWorkflow('exam-grade', {
      nodeId: target.id,
      params: { target: target.id, ...(examId ? { examId } : {}) },
    })
  }

  /**
   * 超级实验室：让导师问清「想做什么实验 / 需要什么功能」后生成一份可交互的超级文档
   * （内置工作流「超级实验室」）。它是个问询类工作流：触发即响铃、对话栏切到主位，
   * 表单压在输入框上方等需求。
   */
  const startSuperLab = (nodeId?: string, shellName?: string) => {
    // 与 newExam 同一条：可省的 nodeId 让「右键某一个节点新建」落到那一个节点上
    const target = nodeId ? nodeById(getLatest(), nodeId) : activeNode
    if (!target) {
      onToast(t('超级实验室的实验要绑在一个知识点上，先选一个节点'))
      return
    }
    if (!hasKey) {
      onToast(t('超级实验室需要 AI，请先在设置中填写「{0}」的 API Key', providerName))
      onOpenSettings()
      return
    }
    // 指令从节点派生就要带上节点信息：填内容是**在这份超级文档上填**，不是再建一份。
    // 壳的来源两条：画布空壳卡指名道姓（shellName）；文档菜单没指名时，目标下已有的
    // 那份空壳自动顶上（有内容的绝不顶——那是要覆盖交付物的意思）。
    const superdocs = getSuperdocsOfDoc(getLatest(), target.id)
    const shellUuid = shellName
      ? superdocs.find((d) => d.title === shellName)?.id
      : (superdocs.find((d) => superdocCharsOf(d) === 0)?.id ?? undefined)
    agent.runWorkflow('superlab', {
      nodeId: target.id,
      params: { target: target.id, ...(shellUuid ? { shell: shellUuid } : {}) },
    })
    onToast(t('已启动超级实验室：分发器会按认领关系派给承接 Agent，确认表单在角色阵容里'))
  }

  /**
   * 生成 / 重排一个节点的学习路线（内置工作流「生成结构」，指令见 learn/workflows）。
   * 只写这一篇路线正文，章节用 learn 入口声明，不预建子文档。
   *
   * 入口在页头那颗按钮与卡片底栏的「生成」上：那里说的是「眼前这个节点」，
   * 所以必须指名——按可省 nodeId 的同一套口径收参。
   */
  const startOutline = (nodeId?: string) => {
    const target = nodeId ? nodeById(getLatest(), nodeId) : activeNode
    if (!target) return
    if (!hasKey) {
      onToast(t('规划大纲需要 AI，请先在设置中填写「{0}」的 API Key', providerName))
      onOpenSettings()
      return
    }
    agent.runWorkflow('outline', { nodeId: target.id, params: { target: target.id } })
    onToast(t('已请导师规划「{0}」的大纲，大纲页会随写入更新', target.title))
  }

  /**
   * 生成课堂：为课堂节点生成 16:9 连续播放课件（画面 + DOM 动作流 + 讲解语音）。
   */
  const startGenerateClassroom = (classroomNodeUuid: string) => {
    if (!hasKey) {
      onToast(t('生成课堂需要 AI，请先在设置中填写「{0}」的 API Key', providerName))
      onOpenSettings()
      return
    }
    const store = getLatest()
    // 课堂已经文件化：老 data 里是 kind:"classroom"，新 data 是 kind:"file" + viewer:"classroom"。
    const classroom = getNode(store, classroomNodeUuid)
    const isClassroom =
      classroom?.kind === 'classroom' ||
      (classroom?.kind === 'file' && (classroom.data as { viewer?: string }).viewer === 'classroom')
    if (!classroom || !isClassroom) {
      onToast(t('未找到关联节点，无法生成课堂'))
      return
    }
    // 来源文档优先按边追溯最近的真文档（支持 doc → outline → classroom 两跳）；
    // 没有边才退回目标根 / 当前节点。课堂自己的 uuid 不能当文档上下文。
    const goal = store.goals.find((g) => g.id === classroom.goalId)
    const rootNode = getNode(store, goal?.rootNodeId)
    const activeRaw = activeNode ? getNode(store, activeNode.id) : undefined
    const docId =
      findUpstreamDoc(store, classroom.id)?.id ||
      (rootNode?.kind === 'doc' ? rootNode.id : undefined) ||
      (activeRaw?.kind === 'doc' && activeRaw.id !== classroom.id ? activeRaw.id : undefined)
    if (!docId) {
      onToast(t('未找到课堂依据的教学文档，无法生成课堂'))
      return
    }
    agent.runWorkflow('classroom', {
      nodeId: docId,
      params: { docId, classroomId: classroom.id },
    })
    onToast(t('已为课堂启动课件生成工作流，设计师正在规划连续播放的画面与讲解…'))
  }

  /**
   * 工作流列表（超级导师设置 → 工作流）：三级并成一张，当前目标裁剪。
   * 从列表直接跑的入口也在这里：内置条目里能直接从列表跑的都不带占位参数。
   */
  const workflowRows = useMemo(() => listWorkflowRows(store, activeGoalId), [store, activeGoalId])
  const runWorkflowRow = (row: WorkflowRow) => {
    if (!hasKey) {
      onToast(t('运行工作流需要 AI，请先在设置中填写「{0}」的 API Key', providerName))
      onOpenSettings()
      return
    }
    if (!activeNode) {
      onToast(t('先选一个知识点：工作流要在它的上下文里跑'))
      return
    }
    // 外部触发统一交给 runWorkflow 里的工作流分发器，按全局注册表的认领关系分派。
    agent.runWorkflow(row.id, { nodeId: activeNode.id })
    onToast(t('已启动「{0}」', t(row.name)))
  }
  /** 设置里的删除（FlowTab 先弹过确认框）：只删登记的，内置的到不了这里 */
  const removeWorkflowRow = (row: WorkflowRow) => {
    set(removeWorkflow(getLatest(), row.id))
    onToast(t('已删除工作流「{0}」', t(row.name)))
  }

  return {
    newExam,
    requestGrading,
    startSuperLab,
    startBrowserUse,
    startOutline,
    startGenerateClassroom,
    workflowRows,
    runWorkflowRow,
    removeWorkflowRow,
  }
}

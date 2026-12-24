/*
 * This file owns all the buttons that hand a task to a tutor workflow: exam generation, regrading,
 * super lab, browser action, outline, and direct run / delete of workflows in the settings list.
 * Plus two pure-local actions in learning status (change self-eval, delete wrong memory), which
 * share the same parameter rule for 'which node it acts on' as workflows: an optional nodeId
 * always means 'omitted = current node, named = the one right-clicked'.
 *
 * The unified 'no API key configured' rule also lives here: intercept, explain, and open
 * settings — writing it per entry would sooner or later leave one out.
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

/** Host capabilities and ready-derived values needed by the workflow starters. */
export interface WorkflowStartersDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  onToast: (msg: string) => void
  onOpenSettings: () => void
  agent: AgentApi
  hasKey: boolean
  providerName: string
  /** Current node / goal: the default for the optional nodeId, and the trim basis for the workflow list. */
  activeNode: KnowledgeNode | null
  activeNodeId: string | null
  activeGoal: LearnStore['goals'][number] | null
  activeGoalId: string | null
  store: LearnStore
  setCreating: (v: boolean) => void
}

/**
 * The tutor workflow starter set.
 * The returned actions are consumed in three places: explorer context menu, document-area float
 * group, and the chat bar's slash command and more menu.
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

  /** Browser action: hand to the tutor via the built-in browser (view = screenshot, input = simulated mouse/keyboard); low-tier reasoning takes the fast flow. */
  const startBrowserUse = useCallback((nodeId?: string) => {
    // The named node (kept-alive tab panel) wins; omitted = current node.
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
   * Add a test paper: **do not ask type and difficulty first**, run the built-in 'exam generation'
   * workflow directly — the tutor asks the user itself (type / difficulty asked by it, time limit
   * estimated from question count and difficulty, see EXAM_INSTRUCTION in learn/workflows).
   */
  const newExam = (nodeId?: string) => {
    // Optional nodeId: the document-area tips say 'current node', while the explorer context menu says
    // 'the one I right-clicked' — the latter must be named, otherwise right-clicking on A puts the exam on B.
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
    // Pin the delivery boundary with the instruction: this round produces a paper under the target doc, not a tree.
    // When an empty shell exists on the canvas, api.node.create reuses it in place (same-id absorption); otherwise it creates fresh — both paths are it.
    agent.runWorkflow('exam', { nodeId: target.id, params: { target: target.id } })
  }

  /**
   * Manually rerun 'grading + explanation': for when the tutor dropped mid-way or no key was
   * configured then. Takes nodeId and examId: the entry is the explorer test-paper row context menu,
   * which refers to **one specific** paper — examId goes out with the workflow arguments to pin this
   * round's grading target (when several papers of the same node await closure, omitting it lands
   * everything on the 'latest' one: right-click A, grade B).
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
   * Super lab: after the tutor clarifies 'what experiment / feature you want', generate an
   * interactive super doc (built-in 'super lab' workflow). It is an inquiry workflow: triggers and
   * rings, the chat bar moves to main position, and the form presses above the input awaiting the
   * request.
   */
  const startSuperLab = (nodeId?: string, shellName?: string) => {
    // Same as newExam: the optional nodeId lets 'create from right-clicking a node' land on that node.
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
    // Instruction derived from a node must carry the node info: filling content is **on this super doc**, not creating another.
    // The shell has two sources: the empty-shell card on the canvas names it (shellName); when the document menu does not name one, the existing
    // empty shell under the target steps up automatically (one with content never steps up — that would mean overwriting the deliverable).
    const superdocs = getSuperdocsOfDoc(getLatest(), target.id)
    const shellUuid = shellName
      ? superdocs.find((d) => d.title === shellName)?.id
      : (superdocs.find((d) => superdocCharsOf(d) === 0)?.id ?? undefined)
    agent.runWorkflow('superlab', {
      nodeId: target.id,
      claimNodeId: shellUuid ?? target.id,
      params: { target: target.id, ...(shellUuid ? { shell: shellUuid } : {}) },
    })
    onToast(t('已启动超级实验室：分发器会按认领关系派给承接 Agent，确认表单在角色阵容里'))
  }

  /**
   * Generate / reorder one node's learning route (built-in 'generate structure' workflow, see
   * instructions in learn/workflows). It writes only this one route body; chapters are declared via
   * learn entries, no sub-docs are pre-created.
   *
   * The entry is the header button and the 'generate' on the card bottom bar: it refers to 'the node
   * in front', so it must be named — parameters follow the same optional-nodeId rule.
   */
  const startOutline = (nodeId?: string) => {
    const target = nodeId ? nodeById(getLatest(), nodeId) : activeNode
    if (!target) return
    if (!hasKey) {
      onToast(t('规划大纲需要 AI，请先在设置中填写「{0}」的 API Key', providerName))
      onOpenSettings()
      return
    }
    agent.runWorkflow('outline', { nodeId: target.id, claimNodeId: target.id, params: { target: target.id } })
    onToast(t('已请导师规划「{0}」的大纲，大纲页会随写入更新', target.title))
  }

  /**
   * Generate classroom: produce a 16:9 continuous-play slideshow for the classroom node (visuals +
   * DOM action flow + narration voice).
   */
  const startGenerateClassroom = (classroomNodeUuid: string) => {
    if (!hasKey) {
      onToast(t('生成课堂需要 AI，请先在设置中填写「{0}」的 API Key', providerName))
      onOpenSettings()
      return
    }
    const store = getLatest()
    // Classroom is file-based now: old data has kind:"classroom", new data is kind:"file" + viewer:"classroom".
    const classroom = getNode(store, classroomNodeUuid)
    const isClassroom =
      classroom?.kind === 'classroom' ||
      (classroom?.kind === 'file' && (classroom.data as { viewer?: string }).viewer === 'classroom')
    if (!classroom || !isClassroom) {
      onToast(t('未找到关联节点，无法生成课堂'))
      return
    }
    // The source doc traces the nearest real document by edge first (supports the two-hop doc → outline → classroom);
    // without an edge, fall back to the target root / current node. The classroom's own uuid cannot serve as document context.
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
      claimNodeId: classroom.id,
      params: { docId, classroomId: classroom.id },
    })
    onToast(t('已为课堂启动课件生成工作流，设计师正在规划连续播放的画面与讲解…'))
  }

  /**
   * Workflow list (super tutor settings → workflows): the three levels merged into one, trimmed
   * by the current goal. Direct-run entries from the list live here too: built-in entries runnable
   * from the list carry no placeholder args.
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
    // External triggers go to the workflow dispatcher in runWorkflow, dispatched by the global registry's claim relation.
    agent.runWorkflow(row.id, { nodeId: activeNode.id })
    onToast(t('已启动「{0}」', t(row.name)))
  }
  /** Delete in settings (FlowTab shows the confirmation dialog first): only registered entries are deleted; built-ins cannot reach here. */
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

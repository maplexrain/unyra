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
      onToast(t('Browser use needs an API — set the {0} API Key in Settings first', providerName))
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
      onToast(t('Generating an exam needs AI — set the {0} API Key in Settings first', providerName))
      onOpenSettings()
      return
    }
    if (examNeedingWork(getLatest(), target.id)) {
      onToast(t('An exam is still awaiting grading or explanations — let the tutor wrap that up first'))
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
      onToast(t('Grading and explanations need AI — set the {0} API Key in Settings first', providerName))
      onOpenSettings()
      return
    }
    if (!examNeedingWork(getLatest(), target.id)) {
      onToast(t('No exam on this node is waiting for grading or explanations'))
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
      onToast(t('A Super Lab experiment needs a knowledge node — pick one first'))
      return
    }
    if (!hasKey) {
      onToast(t('Super Lab needs AI — set the {0} API Key in Settings first', providerName))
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
    onToast(t('Super lab started: the dispatcher routes it to the agent that claimed it; confirm the form in the roster.'))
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
      onToast(t('Planning the outline needs AI — set the {0} API Key in Settings first', providerName))
      onOpenSettings()
      return
    }
    agent.runWorkflow('outline', { nodeId: target.id, claimNodeId: target.id, params: { target: target.id } })
    onToast(t('Asked the tutor to plan the outline of "{0}"; the outline page updates as it writes', target.title))
  }

  /**
   * Generate classroom: produce a 16:9 continuous-play slideshow for the classroom node (visuals +
   * DOM action flow + narration voice).
   */
  const startGenerateClassroom = (classroomNodeUuid: string) => {
    if (!hasKey) {
      onToast(t('Generating a classroom needs AI: set the API key for "{0}" in Settings first', providerName))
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
      onToast(t('No related node found; cannot generate classroom'))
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
      onToast(t('No lesson document found to build the classroom; cannot generate'))
      return
    }
    agent.runWorkflow('classroom', {
      nodeId: docId,
      claimNodeId: classroom.id,
      params: { docId, classroomId: classroom.id },
    })
    onToast(t('Started lesson generation workflow; the designer is planning scenes and narration…'))
  }

  /**
   * Workflow list (super tutor settings → workflows): the three levels merged into one, trimmed
   * by the current goal. Direct-run entries from the list live here too: built-in entries runnable
   * from the list carry no placeholder args.
   */
  const workflowRows = useMemo(() => listWorkflowRows(store, activeGoalId), [store, activeGoalId])
  const runWorkflowRow = (row: WorkflowRow) => {
    if (!hasKey) {
      onToast(t('Running a workflow needs AI — set the {0} API Key in Settings first', providerName))
      onOpenSettings()
      return
    }
    if (!activeNode) {
      onToast(t('Pick a knowledge node first: the workflow runs in its context'))
      return
    }
    // External triggers go to the workflow dispatcher in runWorkflow, dispatched by the global registry's claim relation.
    agent.runWorkflow(row.id, { nodeId: activeNode.id })
    onToast(t('Started "{0}"', t(row.name)))
  }
  /** Delete in settings (FlowTab shows the confirmation dialog first): only registered entries are deleted; built-ins cannot reach here. */
  const removeWorkflowRow = (row: WorkflowRow) => {
    set(removeWorkflow(getLatest(), row.id))
    onToast(t('Deleted workflow "{0}"', t(row.name)))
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

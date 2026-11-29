/**
 * 工作流注册表：按 agent（role）登记，不做全局注册。
 *
 * 每个 role 的内置工作流只属于它自己；用户还可以在某位 agent 的 profile 里追加
 * `workflowDefs`。两处合并后按 id 去重，role 的 `workflow.list/get` 与 work 的
 * `work.send({ workflow })` 都从这里取，保证看到的和能执行的是同一份定义。
 */
import type { AgentProfileId } from '../agentProfile'
import {
  normalizeWorkflowDefinition,
  normalizeWorkflowDefinitions,
  type WorkflowDefinition,
} from './types'

const TUTOR_WORKFLOWS: WorkflowDefinition[] = [
  {
    id: 'learning-path',
    name: '学习路线规划',
    description:
      '仅当用户明确提出某个具体知识点 / 主题，并表达“想系统学、系统性学习、从头学、规划学习路线、带我入门”等长期学习意图时使用；闲聊、单题问答、临时解释或只要一段资料时不要触发。',
    params: [
      {
        name: 'topic',
        description: '学习目标：用户提出的具体知识点或主题（不要写成泛泛的“学习”）',
      },
    ],
    todoList: [
      '读取拓扑图情况&查看文档组件',
      '发起 ask，对用户进行摸底',
      '通过 web search 和 fetch 进行系统性调研',
      '创建该知识的教学文档根节点并编写内容&增加大纲节点挂载教学文档根节点身上',
      '根据调研结果在大纲节点上列出大纲列表（学习路线）',
      '确认本次任务中创建了 教学文档节点*1 大纲节点*1 & 交付教学文档和参考来源',
    ],
  },
]

const DISPATCHER_WORKFLOWS: WorkflowDefinition[] = [
  {
    id: 'dispatch',
    name: '任务分派',
    description: '把一个目标拆成可执行步骤并派给合适的 role / work。',
    params: [{ name: 'goal', description: '要完成的目标描述' }],
    todoList: [
      '拆解目标：{{goal}}',
      '确认需要哪些 role / work 承接',
      '逐项派活并记录承接者',
      '汇总各承接者回传并核对交付',
    ],
  },
]

const EXAMINER_WORKFLOWS: WorkflowDefinition[] = [
  {
    id: 'exam-paper',
    name: '生成试卷',
    description: '按文档和题量出卷，最后自检答案与覆盖。',
    params: [
      { name: 'docId', description: '出卷依据的文档节点 id' },
      { name: 'count', description: '题目数量' },
    ],
    todoList: [
      '读取文档 {{docId}} 的知识点与难度分布',
      '按 {{count}} 道题设计题型与分值',
      '生成试卷并写入 {{docId}} 对应节点',
      '逐题核对答案、解析与知识点覆盖',
    ],
  },
]

const DESIGNER_WORKFLOWS: WorkflowDefinition[] = [
  {
    id: 'classroom',
    name: '生成互动课堂',
    description: '把文档内容设计成可操作的课堂课件。',
    params: [{ name: 'docId', description: '课堂依据的文档节点 id' }],
    todoList: [
      '读取文档 {{docId}} 并提炼可交互的关键概念',
      '设计课堂步骤与交互控件',
      '生成课堂课件并挂到 {{docId}}',
      '走查交互状态与移动端布局',
    ],
  },
]

const RESEARCHER_WORKFLOWS: WorkflowDefinition[] = [
  {
    id: 'research',
    name: '联网调研',
    description: '围绕一个主题查证来源并产出可引用的结论。',
    params: [{ name: 'topic', description: '调研主题' }],
    todoList: [
      '拆解调研主题：{{topic}}',
      '检索并筛选权威来源',
      '逐篇读取原文、核对关键事实',
      '汇总结论、分歧与可引用来源',
    ],
  },
]

const FIXER_WORKFLOWS: WorkflowDefinition[] = [
  {
    id: 'fix-render',
    name: '修复内容渲染',
    description: '定位指定文档的解析 / 渲染失败并修到可正常显示。',
    params: [{ name: 'docId', description: '需要修复的文档节点 id' }],
    todoList: [
      '读取文档 {{docId}} 并复现渲染失败',
      '定位失败内容的最小片段与语法原因',
      '修复 {{docId}} 的正文并重新渲染',
      '回归检查其它图表与公式没有被改坏',
    ],
  },
]

const BUILTIN_WORKFLOWS: Partial<Record<AgentProfileId, WorkflowDefinition[]>> = {
  tutor: TUTOR_WORKFLOWS,
  dispatcher: DISPATCHER_WORKFLOWS,
  examiner: EXAMINER_WORKFLOWS,
  designer: DESIGNER_WORKFLOWS,
  researcher: RESEARCHER_WORKFLOWS,
  fixer: FIXER_WORKFLOWS,
}

/** 某位 agent 的完整注册表：内置 + 该 profile 的追加定义。 */
export function workflowsForAgent(roleId: AgentProfileId, custom?: unknown): WorkflowDefinition[] {
  const builtin = (BUILTIN_WORKFLOWS[roleId] ?? []).map((w) => normalizeWorkflowDefinition(w)).filter((w): w is WorkflowDefinition => !!w)
  const extra = normalizeWorkflowDefinitions(custom)
  const byId = new Map(builtin.map((w) => [w.id, w]))
  for (const def of extra) byId.set(def.id, def)
  return [...byId.values()]
}

export function findWorkflowForAgent(
  roleId: AgentProfileId,
  id: string,
  custom?: unknown,
): WorkflowDefinition | null {
  const wanted = id.trim()
  if (!wanted) return null
  return workflowsForAgent(roleId, custom).find((w) => w.id === wanted) ?? null
}

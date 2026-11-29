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
      '仅当用户明确提出某个具体知识点 / 主题，并表达“想系统学、系统性学习、从头学、规划学习路线、带我入门”等长期学习意图时使用；闲聊、单题问答、临时解释或只要一段资料时不要触发。默认交付一份教学文档 + 一个大纲（总纲），章节文档按需展开。',
    params: [
      {
        name: 'topic',
        description: '学习目标：用户提出的具体知识点或主题（不要写成泛泛的“学习”）',
      },
      {
        name: 'language',
        description: '讲解语言；可省略',
        default: '中文（zh-CN）',
      },
      {
        name: 'goal',
        description: '学习目标 / 用途（如应试、工作、兴趣入门）；可省略',
        default: '建立可执行的学习路线',
      },
      {
        name: 'dailyMinutes',
        description: '每天可投入的分钟数；可省略',
        default: 30,
      },
      {
        name: 'deliverableScope',
        description: '交付范围：outline-only 只建总纲；outline+chapters 才展开章节；可省略',
        default: 'outline-only（只建总纲，不批量建章节文档）',
      },
    ],
    todoList: [
      '一次装载：同轮并发 task.list / node.list / component.list / node.help() / node.help("doc") / node.help("outline") / userInfo.get；全部 await，读回 doc/outline 的 createFields/updateFields 与可用组件，只记录本次要用的组件签名（不凑数全取），拓扑、组件与字段规范写入 api.tmp，后续只读 tmp，禁止重复装载',
      '摸底与调研：先按 {{language}}、目标「{{goal}}」、每日 {{dailyMinutes}} 分钟、范围「{{deliverableScope}}」核对画像；用 web.search({ need_content: true }) 取材，fetch 只抓选定 URL 并读 content 字段，调研摘要落 api.tmp；再只对真正缺失且影响结果的项发一次 ask，已有默认值不要重问',
      '一次提交：同一段代码先 node.create doc（title、data.teaching 写正文、data.description）拿 id，再 node.create outline（parentId=docId、data.intro、data.children=按「{{topic}}」的学习路线逐条列出）；标题避开空格与特殊字符；create 返回的 id/kind 就是断言依据，禁止建完再回读核对',
      '轻量校验与修正：只读一次创建结果；doc 正文在 data.teaching，outline 目标项在 data.slots（不是 data.children），链接文案用返回的 key；只修必要字段，不重复回读同一节点',
      '收口与交付：默认只交付「教学文档*1 + 大纲*1」；task.list 确认全部 todo 已 flag 后 task.submit，再用 host.send 交文档 id、大纲 id 与参考来源；只有 {{deliverableScope}} 含 chapters 时才按总纲逐章展开',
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

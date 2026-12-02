/**
 * 智能体的**独立设置**（per-agent profile）与**role 分工**（能力面分配）。
 *
 * 为什么要单独一份而不是塞进 AgentSettings 的顶层字段：设置里的每片配置原本回答的是
 * 「超级导师怎么跑」——但系统里不止一位 role，它们各有各的名字与头像、各自能碰哪些 api、
 * 各自能触发哪些工作流、各自跑在哪家模型上。这些「按 role 各一份」的配置就住进
 * profiles：<role id> → AgentProfile。
 *
 * 存储跟着 AgentSettings 走（setting.yaml 的 agent 段，users/{uid}/setting.yaml）：
 * 同一份文件、同一个生命周期、同一套订阅（saveAgentSettings 会广播）。
 *
 * 缺省语义贯穿始终：**profile 里没写的字段 = 跟随现状**——名字用默认名、模型跟随全局
 * 默认、档位跟随全局滑条、api 与工作流按 role 分工面走。只有用户显式改过的字段才落盘，
 * 所以归一化剥掉空壳（没有任何自定义字段的 profile 不存）。
 */

import type { ReasoningEffort } from '../ai/types'
import { resolveGlobal, type AiSettings } from '../ai/settings'
import type { ResolvedProvider } from '../ai/client'
import type { AgentStrategySet } from './strategy'
import type { McpServerConfig } from '../../shared/ipc/mcp'
import type { WorkflowDefinition } from './workflow/types'
import { loadAgentSettings, saveAgentSettings, type AgentSettings } from './settings'

/**
 * role id（内置团队 role；interface 的 AgentTeamMode 仍是历史命名）：
 * - tutor       导师：主讲与协调（教学对话、大纲、画像），教学主线 role；
 * - dispatcher  助理龟：**只调度、不执行**；接需求、分派、盯进度、汇报，日程安排由它派出的 work 落地。
 *               外部工作流由工作流分发器按全局注册表认领关系直接派给承接 Agent；
 * - examiner    出卷师：试卷命题、判分与错题讲解；
 * - designer    设计师：互动课堂课件与超级实验室；
 * - researcher  调研员：联网调研与内置浏览器实操；
 * - fixer       维修员：修复问题（目前仅解析失败的函数图像语法，用户主动触发）。
 * - nvwa        女娲龟：按用户指令创建 / 修改 / 删除外部智能体；只碰 external agent 的配置，
 *               不做教学、内容或调度。
 */
export type AgentProfileId = 'tutor' | 'dispatcher' | 'examiner' | 'designer' | 'researcher' | 'fixer' | 'nvwa'

/** 挂在目标上的团队 role */
export type AgentVoice = AgentProfileId

/** 全部挂目标的 role（tutor 在前：老数据没有 voice 字段时兜到它；调度员随后——它是任务入口） */
export const AGENT_VOICES: readonly AgentVoice[] = ['tutor', 'dispatcher', 'examiner', 'designer', 'researcher', 'fixer', 'nvwa']

/**
 * 全部团队 role 的名单（role-work 之后一个 role 一段对话，可按需带多个 work）。
 * 顺序只服务运行时遍历，界面顺序见 components/learn/agent-team/agentRoster。
 */
export const AGENT_ROLE_IDS: readonly AgentProfileId[] = [
  'tutor', 'dispatcher', 'examiner', 'designer', 'researcher', 'fixer', 'nvwa',
]

/**
 * **内容生成**标签：注入**学习者画像**（见 agent/userInfo）的声部——产出面向
 * 学习者的内容才需要贴合这个人；调研 / 修复类声部拿到画像只是噪声。
 * 写作策略已改为每个 Agent 自己的 profile 策略，不再由这张标签决定。
 */
export const CONTENT_VOICES: ReadonlySet<AgentVoice> = new Set(['tutor', 'examiner', 'designer'])

/**
 * 已退役声部的**legacy 别名**：老数据里还有它们的痕迹（确定性会话 id 的声部段、
 * 固化提示词的角色行），载入时映射到承接了其职责的现役声部——判卷官并入了出卷师。
 */
export const LEGACY_VOICE_ALIAS: Readonly<Record<string, AgentVoice>> = { grader: 'examiner' }

/** 挂在 Agent 实体上的专属提示词：不是文件，随 profile 一起落库，按层注入。 */
export interface AgentPrompt {
  id: string
  name: string
  layer: 'role' | 'work'
  content: string
}

/** 一位智能体的独立设置。缺省字段 = 跟随默认 / 全局，见模块顶部说明 */
/** 追加给 Agent 的全局 API 组（不在该层固有面上时才允许添加） */
export interface AgentApiAddition {
  layer: 'role' | 'work'
  /** api 组名（api.<group>） */
  group: string
}

export interface AgentProfile {
  /** 显示名覆盖；空 / 缺省 = 默认名（自由对话 / 导师龟 / 做题龟 …） */
  name?: string
  /** 头像 id（AGENT_AVATARS 目录）；缺省 = 默认头像（各自的那只龟龟） */
  avatar?: string
  /** 一句话简介；名册副标题会优先显示它，缺省 = 注册表里的职责文案 */
  bio?: string
  /** 挂在实体上的专属提示词（role / work 分层）；不走提示词文件库，可随时编辑删除 */
  prompts?: AgentPrompt[]
  /** 旧版工作流允许清单；新版本已由实体自有工作流取代，仅作兼容读取 */
  workflows?: string[]
  /**
   * 这个 Agent 自己注册的工作流定义。工作流不再进全局注册表、也没有认领关系：
   * 定义跟着实体走，载入时由分发器建立「工作流 id → 持有 Agent」索引。
   */
  workflowDefs?: WorkflowDefinition[]
  /** 在固有 API 面之外追加的全局 API 组（按 role / work 分层） */
  apiAdditions?: AgentApiAddition[]
  /**
   * 这个 Agent 挂载的 MCP 服务器（声明挂在实体上，不搞全局注册表）。
   * 只有它的 work 沙箱能用 `api.mcp.*`；role 层不开放 MCP。
   */
  mcp?: McpServerConfig[]
  /**
   * 这个 Agent 自己的策略：role 层与 work 层各一组策略类。
   * 选中的具体策略会在对应层初始化时进入系统提示词；没有策略的 Agent 不显示切换入口。
   */
  strategies?: AgentStrategySet
  /**
   * 外部智能体的基座 role：能力面、提示词基座与工作流内置面都复用这位内置 role。
   * 缺省 = tutor。
   */
  baseRole?: AgentVoice
  /** 外部智能体标记（由用户数据目录里的 agent.json 建立，不参与内置名单） */
  external?: boolean
  /** 提供商覆盖（providers 的 id）；缺省 = 跟随全局默认 */
  providerId?: string
  /** 模型覆盖（必须属于生效的提供商，否则回落该提供商默认模型） */
  model?: string
  /** 思考档位覆盖；缺省 = 跟随全局滑条（全应用唯一那份） */
  effort?: ReasoningEffort
}

/**
 * 头像目录：id → 展示名。可视映射在 components 一侧（agentAvatars.tsx：龟龟图片 +
 * lucide 图标），这里只存纯数据。龟龟是内置 role 的既有默认形象，图标款是设置里的备选。
 */
export const AGENT_AVATARS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'turtle-tutor', label: '导师龟' },
  { id: 'turtle-dispatcher', label: '助理龟' },
  { id: 'turtle-examiner', label: '做题龟' },
  { id: 'turtle-designer', label: '设计龟' },
  { id: 'turtle-researcher', label: '调研龟' },
  { id: 'turtle-fixer', label: '维修龟' },
  { id: 'nvwa', label: '女娲龟' },
  { id: 'chat', label: '对话气泡' },
  { id: 'grad', label: '导师帽' },
  { id: 'bot', label: '机器人' },
  { id: 'book', label: '书本' },
  { id: 'flask', label: '实验瓶' },
  { id: 'compass', label: '指南针' },
  { id: 'spark', label: '灵感' },
  { id: 'brain', label: '思维' },
  { id: 'wrench', label: '扳手' },
  { id: 'palette', label: '调色盘' },
  { id: 'route', label: '路线' },
]

/** 默认显示名（各内置 role 的默认称呼） */
export const DEFAULT_AGENT_NAME: Record<AgentProfileId, string> = {
  tutor: '导师龟',
  dispatcher: '助理龟',
  examiner: '做题龟',
  designer: '设计龟',
  researcher: '调研龟',
  fixer: '维修龟',
  nvwa: '女娲龟',
}
export const DEFAULT_AGENT_AVATAR: Record<AgentProfileId, string> = {
  tutor: 'turtle-tutor',
  dispatcher: 'turtle-dispatcher',
  examiner: 'turtle-examiner',
  designer: 'turtle-designer',
  researcher: 'turtle-researcher',
  fixer: 'turtle-fixer',
  nvwa: 'nvwa',
}

/** 内置智能体简介（设置页只读、名册副标题、api.agent.list 三处共用同一份文案） */
export const DEFAULT_AGENT_BIO: Record<AgentProfileId, string> = {
  tutor: '教学主线的主讲与协调者：带学习目标、讲知识、分诊需求，再派给合适的 role 或 work。',
  dispatcher: '助理龟：接需求、分派、盯进度、如实汇报，并负责把日程提醒安排给派出的 work；不生产内容，外部工作流按认领关系直接派给承接 Agent。',
  examiner: '出卷、阅卷与错题讲解：按目标进度安排练习，盯住薄弱点反复练。',
  designer: '互动课堂与超级文档（超级实验室）：把抽象知识做成可操作、可观察的课件与实验。',
  researcher: '联网调研与浏览器实操：找资料、核事实、对比来源，最后给出可引用的结论。',
  fixer: '内容修复师：定位函数图像与内容语法的解析失败，修到能正常渲染。',
  nvwa: '造物与改命：按用户指令创建、修改、删除外部智能体，管理它们的身份、提示词、API 与工作流；只碰外部 agent，不动内置团队。',
}

/** 某位内置智能体的有效简介：用户旧数据里的 bio 优先，否则用默认简介 */
export function bioOf(profile: AgentProfile | undefined, agentId: AgentProfileId): string {
  return profile?.bio?.trim() || DEFAULT_AGENT_BIO[agentId]
}

/* ---------- 团队分工：api 能力面 ---------- */

/**
 * **work 层的领域能力面**：role 只负责沟通、调度与固定联网，其他领域执行能力下沉到 work。
 * 这里保留原有分工表，作为 `workPlaneOfRole` 的输入；role 自己的 `AGENT_API_PLANES`
 * 不再读取它（role 固定 node 只读 + tmp/web/work/chat/agent/delivery + see/ask/fetch/compact）。
 * work 的固定面没有 compact：上下文满了只能弃用换新，不在 work 层压缩。
 *
 * 分配原则：
 * - **see / ask 是全员固定基础能力**（role 与 work 都有）：看图、结构化收集答案不按职责裁剪；
 *   delivery 只给 role，work 的交付账随 `host.send({ delivery })` 回传；
 * - 领域组只给对应的 work（exam → 出卷、classroom → 设计、browser → 调研、
 *   schedule → 助理、process → 导师派出的 work）——职责拆分就是能力面拆分；
 * - **web（search / fetch）与 fetch 顶层是全员固定联网面**：每位 role 自己的 work
 *   都能直接查资料、读原文，不再只挂在调研员身上；
 * - 临时变量（tmp）与回传 role 的 host 也是固定项。
 */
export interface AgentApiPlane {
  /** 文档与设置页展示的 api 组（'core' 只作文档展示；运行时放行走 topLevel + 组名） */
  groups: readonly string[]
  /** 运行时放行的顶层函数（core 组的成员在运行时按裸函数名对账，见 sandbox/execute） */
  topLevel: readonly string[]
}

/** 领域 work 通用顶层原语：等待、表单、响铃；work 层不做上下文压缩 */
const CORE_TOP_LEVEL_ALL = ['pathlist', 'wait', 'ask', 'tiktok'] as const
/** 全员固定联网面：fetch（web.fetch 的别名）与看图 see，所有 work 都持有 */
const CORE_TOP_LEVEL_WEB = [...CORE_TOP_LEVEL_ALL, 'fetch', 'see'] as const

export const WORK_DOMAIN_PLANES: Record<AgentVoice, AgentApiPlane> = {
  tutor: {
    groups: [
      'node', 'tmp', 'userInfo', 'method',
      'delivery', 'ui',
      'files', 'process', 'work', 'chat', 'design', 'web',
    ],
    // web / fetch 是全员固定联网面；browser 仍是调研员的专属
    topLevel: CORE_TOP_LEVEL_WEB,
  },
  dispatcher: {
    // 助理龟派出的 work：能现查目标结构、安排日程、跑具体执行；没有自己的沟通通道
    groups: ['tmp', 'node', 'schedule', 'work', 'chat', 'web'],
    // 派活前要 ask 澄清；交付前要响铃提醒
    topLevel: CORE_TOP_LEVEL_WEB,
  },
  examiner: {
    groups: [
      'node', 'exam', 'tmp', 'userInfo',
      'delivery', 'web', 'ui', 'files', 'work', 'chat', 'design',
    ],
    topLevel: CORE_TOP_LEVEL_WEB,
  },
  designer: {
    groups: ['node', 'tmp', 'method', 'delivery', 'classroom', 'work', 'chat', 'design', 'web'],
    // web / fetch 全员固定；课堂与实验的领域能力仍只在 design / classroom
    topLevel: CORE_TOP_LEVEL_WEB,
  },
  researcher: {
    groups: ['tmp', 'delivery', 'web', 'browser', 'work', 'chat'],
    topLevel: CORE_TOP_LEVEL_WEB,
  },
  fixer: {
    groups: ['node', 'tmp', 'work', 'chat', 'web'],
    topLevel: CORE_TOP_LEVEL_WEB,
  },
  nvwa: {
    // 造物龟的 work：真正执行外部 agent 的创建 / 修改 / 删除；role 只负责派活
    groups: ['tmp', 'agentAdmin', 'work', 'chat', 'web'],
    topLevel: CORE_TOP_LEVEL_WEB,
  },
}

/**
 * role 层能力面：所有内置 role 只保留「对外沟通 + 对内调度 + 固定联网」所需的固定面。
 * 除固定 web 组外，领域组（exam / classroom / browser / files …）全部只在 work 面出现；
 * node 只以只读的 list / get 进 role 固定面（看树、读节点，写操作仍在 work）。
 * **see / compact / fetch 是全员固定基础能力**；`ask` 已不在 role 面（2026-12-02 架构优化）：
 * 前台层是「意识」，不阻塞在表单上；要用户拍板就派 work 用 work 的 ask 去问，role 的 loop 不等答案。
 * `help` 恒在场，渲染时单独补；`agent` 只提供只读名录。
 */
export const ROLE_FIXED_GROUPS = ['node', 'memory', 'tmp', 'web', 'work', 'chat', 'agent', 'delivery', 'workflow'] as const
/** role 固定顶层：上下文压缩交接 + 全员基础能力 see / fetch（ask 已移交 work 层） */
export const ROLE_FIXED_TOP_LEVEL = ['see', 'compact', 'fetch'] as const

/** role 的 node 组只读：能看树、看单节点，不能改结构或正文 */
export const ROLE_NODE_READONLY_METHODS = ['list', 'get'] as const

const ROLE_API_PLANE: AgentApiPlane = {
  groups: ROLE_FIXED_GROUPS,
  topLevel: ROLE_FIXED_TOP_LEVEL,
}

/** 女娲龟的 role 面：和所有 role 一样，只有固定协作面；外部智能体管理面在 work */
const NVWA_API_PLANE: AgentApiPlane = ROLE_API_PLANE

export const AGENT_API_PLANES: Record<AgentVoice, AgentApiPlane> = {
  tutor: ROLE_API_PLANE,
  dispatcher: ROLE_API_PLANE,
  examiner: ROLE_API_PLANE,
  designer: ROLE_API_PLANE,
  researcher: ROLE_API_PLANE,
  fixer: ROLE_API_PLANE,
  nvwa: NVWA_API_PLANE,
}

/**
 * 运行时 apiAllow（sandbox/execute 通道口按 `api.<名>` 的首段对账）：role 的组名 +
 * 放行的顶层函数名。'core' 只是文档展示组，运行时不存在 api.core.*，不进清单。
 *
 * additions 是实体在固有面之外追加的 API 组（见 AgentProfile.apiAdditions）：
 * 只对当前层生效，且不会改变固有面本身。
 */
export function agentRuntimeApiAllow(voice: AgentVoice, additions?: readonly string[]): string[] {
  return [
    ...AGENT_API_PLANES[voice].groups.filter((g) => g !== 'core'),
    ...AGENT_API_PLANES[voice].topLevel,
    ...(additions ?? []).filter((g) => g && g !== 'core'),
  ].filter((name, index, all) => all.indexOf(name) === index)
}

/** role 的组内方法白名单：目前只有 node 只读 */
export function agentRuntimeApiMethods(voice: AgentVoice): Record<string, string[]> {
  const allow: Record<string, string[]> = {}
  if (AGENT_API_PLANES[voice].groups.includes('node')) allow.node = [...ROLE_NODE_READONLY_METHODS]
  return allow
}

/**
 * work 层的领域面：从 role 的领域分组派生，去掉 role 专属/人机交互/审批类，
 * 补上 work 唯一的对外通道 host。
 *
 * work 不直接面对用户：ask 会借用所属 role 的身份落进对应通道的气泡；它用 host.send 交回 role，
 * 由 role 决定怎么对用户说。
 */
const WORK_EXCLUDED_GROUPS: ReadonlySet<string> = new Set(['work', 'chat', 'ui', 'delivery'])
const WORK_EXCLUDED_TOP_LEVEL: ReadonlySet<string> = new Set(['tiktok'])

export function workPlaneOfRole(voice: AgentVoice): AgentApiPlane {
  const role = WORK_DOMAIN_PLANES[voice]
  const groups = role.groups.filter((g) => !WORK_EXCLUDED_GROUPS.has(g))
  if (!groups.includes('tmp')) groups.unshift('tmp')
  // task 是 work 的固定执行面：每个 work 都能建清单、记 todo、提交
  if (!groups.includes('task')) groups.unshift('task')
  // work 不再单独登记交付：交付随 host.send 一起带回 role。
  if (!groups.includes('host')) groups.push('host')
  // 固定联网面：web / fetch 全员持有，不随 role 分工裁剪。
  if (!groups.includes('web')) groups.unshift('web')
  // 文件与进程是 work 的手脚（用户 2026-12-03）：所有 agent 的 work 都持有，
  // 不再按 role 分工裁剪；skill 的正文 / references / scripts 全靠这两组去读去跑。
  for (const group of ['files', 'process', 'mcp'] as const) {
    if (!groups.includes(group)) groups.push(group)
  }
  const topLevel = role.topLevel.filter((n) => !WORK_EXCLUDED_TOP_LEVEL.has(n))
  // 全员固定基础能力：等、答、看、抓网页。work 不拿 compact——满了只能弃用换新。
  for (const name of ['pathlist', 'wait', 'ask', 'see', 'fetch'] as const) {
    if (!topLevel.includes(name)) topLevel.push(name)
  }
  return { groups, topLevel }
}

export const WORK_API_PLANES: Record<AgentProfileId, AgentApiPlane> = {
  tutor: workPlaneOfRole('tutor'),
  dispatcher: workPlaneOfRole('dispatcher'),
  examiner: workPlaneOfRole('examiner'),
  designer: workPlaneOfRole('designer'),
  researcher: workPlaneOfRole('researcher'),
  fixer: workPlaneOfRole('fixer'),
  nvwa: workPlaneOfRole('nvwa'),
}

/**
 * work 层固定组（**每个 agent 都持有**）：临时变量 + 固定联网 + 回传 role 的通道
 * + 文件 / 进程 / MCP 三只手（skill 的正文、references、scripts 全靠它们）。
 * 固定顶层：路径名册 + 等、答、看、抓网页。
 */
export const WORK_FIXED_PLANE: AgentApiPlane = {
  groups: ['tmp', 'web', 'task', 'host', 'files', 'process', 'mcp'],
  topLevel: ['pathlist', 'wait', 'ask', 'see', 'fetch'],
}

/** work 运行时 apiAllow：本 role 的 work 面 + 实体追加的 work 层 API 组 */
export function workRuntimeApiAllow(
  role: AgentProfileId,
  additions?: readonly string[],
  opts?: { sharedOnly?: boolean },
): string[] {
  const plane = opts?.sharedOnly ? WORK_FIXED_PLANE : WORK_API_PLANES[role]
  return [...plane.groups.filter((g) => g !== 'core'), ...plane.topLevel, ...(additions ?? []).filter((g) => g && g !== 'core')]
    .filter((name, index, all) => all.indexOf(name) === index)
}

/* ---------- 工作流面（role 仍可触发；work 只在 role 派活时执行） ---------- */

/**
 * **固定能力面**：所有挂目标 role**逐位都持有**的 api 组与顶层函数（AGENT_API_PLANES 求交）。
 * 它是「固定组 / 非固定组」这条分线的唯一口径，设置页的 execute 清单与系统提示词的
 * api 速查都从这里取：
 * - 固定组 = role 协作基座（tmp / work / chat / agent / delivery）+ 固定联网面（web / fetch）
 *   + 人人都有的执行控制（see / compact；ask 已移交 work 层，help 恒在场、渲染时单独补，不算交集成员）；
 * - 非固定组 = 其余按职责分配的域（node / exam / classroom / browser …）。
 *
 * 之所以**求交而不是手写常量**：以后谁的能力面增减（例如给 fixer 补 ask），固定组的
 * 定义会自动跟着「全员都持有」走，不会出现设置页说固定、运行时其实没给的假口径。
 */
export const FIXED_API_PLANE: AgentApiPlane = {
  groups: intersectPlaneField('groups'),
  topLevel: intersectPlaneField('topLevel'),
}

function intersectPlaneField(field: 'groups' | 'topLevel'): readonly string[] {
  const first = AGENT_API_PLANES[AGENT_VOICES[0]][field]
  return first.filter((name) => AGENT_VOICES.every((voice) => AGENT_API_PLANES[voice][field].includes(name)))
}

/** 某位 role 持有的**非固定组**（持面减去固定组，保持 AGENT_API_PLANES 的声明顺序） */
export function variableApiGroupsOf(voice: AgentVoice): string[] {
  return AGENT_API_PLANES[voice].groups.filter((g) => !FIXED_API_PLANE.groups.includes(g))
}

/** 某位 role 的**非固定顶层函数**（help 恒在场，不列；其余减去固定成员） */
export function variableTopLevelOf(voice: AgentVoice): string[] {
  return AGENT_API_PLANES[voice].topLevel.filter((name) => !FIXED_API_PLANE.topLevel.includes(name))
}

/** 某位 role 可派出的 work 的非固定组（work 面减去 work 固定组） */
export function variableWorkGroupsOf(role: AgentProfileId): string[] {
  return WORK_API_PLANES[role].groups.filter((g) => !WORK_FIXED_PLANE.groups.includes(g))
}

/** 某位 role 可派出的 work 的非固定顶层函数（help 恒在场，不列） */
export function variableWorkTopLevelOf(role: AgentProfileId): string[] {
  return WORK_API_PLANES[role].topLevel.filter((name) => !WORK_FIXED_PLANE.topLevel.includes(name))
}

/* ---------- 团队分工：工作流面 ---------- */

/**
 * 每位 role 固定可承接的**内置**工作流（设置里只读、不可增删）。口径：这是各 role 的
 * **规程面**——承接工作流分发器按认领关系派进来的活照规程干，不再是触发入口：
 * - 导师：教学主线（开讲 / 大纲 / 导读 / 划词注解）；
 * - 出卷师：出卷与阅卷；设计师：课件与实验；调研员：浏览器操作；维修员：修图；
 * - 调度员没有执行面（它的活主要靠派 work），只有 compact。
 * compact 全员都有：自动压缩不分 role，长会话都要能交接。
 */
export const AGENT_WORKFLOW_PLANES: Record<AgentVoice, readonly string[]> = {
  tutor: ['teach-node', 'outline', 'outline-guide', 'explain', 'compact'],
  dispatcher: ['compact'],
  examiner: ['exam', 'exam-grade', 'compact'],
  designer: ['classroom', 'superlab', 'compact'],
  researcher: ['browser-use', 'compact'],
  fixer: ['plot-fix', 'compact'],
  nvwa: ['compact'],
}

/** 登记工作流的授权面：builtin = 声部固定面；registered = 登记条目（null = 全部可用） */
export interface AgentWfGrant {
  builtin: ReadonlySet<string>
  registered: ReadonlySet<string> | null
}

/** 登记的工作流只有导师管（教学编排是导师的活，设置里的白名单也只对导师有意义） */
export function agentWfGrant(settings: AgentSettings, voice: AgentVoice): AgentWfGrant {
  const list = settings.profiles?.[voice]?.workflows
  return {
    builtin: new Set(AGENT_WORKFLOW_PLANES[voice]),
    registered: voice === 'tutor' ? wfAllowOf(list) : new Set<string>(),
  }
}

/**
 * 旧工作流入口的兼容说明。
 *
 * 真正的外部触发已经改由 `learn/roleWork/workflowDispatch` 按全局注册表认领关系分派；
 * 调度员只调度、不执行，不再是工作流轮的承接者。compact 例外：压缩是当前会话的维护操作，
 * 不经分发器。
 */
function wfAllowOf(list: string[] | undefined): ReadonlySet<string> | null {
  if (!list) return null
  return new Set(list.map((w) => w.trim().toLowerCase()).filter(Boolean))
}

/** 显示名：profile 的非空名字覆盖，否则默认名（角色编排 / 通道称呼都走这里） */
export function agentNameOf(profile: AgentProfile | undefined, id: string): string {
  const v = profile?.name?.trim()
  return v || defaultAgentNameOf(id)
}

/** 头像 id 的兜底校验：认不出的一律回默认头像 */
export function agentAvatarIdOf(profile: AgentProfile | undefined, id: string): string {
  const v = profile?.avatar?.trim()
  if (v && AGENT_AVATARS.some((a) => a.id === v)) return v
  return isBuiltinAgentId(id) ? DEFAULT_AGENT_AVATAR[id] : 'bot'
}

/* ---------- 读写 ---------- */

export function profileOf(settings: AgentSettings, id: string): AgentProfile {
  return settings.profiles?.[id] ?? {}
}

/**
 * 合并一位智能体的 profile（patch 里的 undefined 字段 = 清除该覆盖）。
 * 全部字段都被清掉时整条删除，不在设置文件里积空壳。
 */
export function updateAgentProfile(id: string, patch: Partial<AgentProfile>): void {
  const cur = loadAgentSettings()
  const next: AgentProfile = { ...cur.profiles?.[id], ...patch }
  const hasAny = Object.values(next).some((v) => v !== undefined)
  const profiles: Record<string, AgentProfile> = { ...(cur.profiles ?? {}) }
  if (hasAny) profiles[id] = next
  else delete profiles[id]
  saveAgentSettings({ ...cur, profiles })
}

/**
 * 整条恢复默认（删除这位智能体的全部覆盖）。
 *
 * **外部智能体的底座要留下**：`external` 与 `baseRole` 不是「用户改过的设置」，而是它
 * 之所以是一位外部智能体的存在方式（能力面 / 提示词基座都按 baseRole 走）。恢复默认
 * 若把这两项一起抹掉，它就从「外部智能体」退化成一条没有来路的 profile——
 * 单智能体设置页的「恢复默认」按钮因此只清覆盖，不清底座。
 */
export function resetAgentProfile(id: string): void {
  const cur = loadAgentSettings()
  const old = cur.profiles?.[id]
  if (!old) return
  const profiles: Record<string, AgentProfile> = { ...(cur.profiles ?? {}) }
  const base: AgentProfile = {
    ...(old.external ? { external: true } : {}),
    ...(old.baseRole ? { baseRole: old.baseRole } : {}),
  }
  if (Object.keys(base).length) profiles[id] = base
  else delete profiles[id]
  saveAgentSettings({ ...cur, profiles })
}

/* ---------- 运行时解析 ---------- */

/**
 * 一轮对话的模型选择解析：在全局默认之上叠加 profile 覆盖。
 * 提供商不存在 / 没配时回落全局默认；模型不属于生效提供商时回落该提供商默认模型；
 * 档位缺省沿用全局滑条（全应用唯一的档位真相，见 learn/effortGuard）。
 */
export function resolveAgentGlobal(
  settings: AiSettings,
  profile: AgentProfile,
): { provider: ResolvedProvider; model: string; effort: ReasoningEffort } {
  const g = resolveGlobal(settings, {
    providerId: profile.providerId?.trim() || undefined,
    model: profile.model?.trim() || undefined,
  })
  return { ...g, effort: profile.effort ?? g.effort }
}

/**
 * 仅聊天 role 的沙箱基座：work / chat / agent / tmp / web，加上顶层 compact / fetch；日程等其余领域能力在 work。
 * 能力面同样由架构固定、不可增删。
 */
/** 内置 role 名单判断（外部智能体不在这里） */
export function isBuiltinAgentId(id: string): id is AgentProfileId {
  return (AGENT_ROLE_IDS as readonly string[]).includes(id)
}

/**
 * 外部智能体的基座 role：能力面、提示词与内置工作流全部复用这位内置 role。
 * 目前外部 agent 统一以 tutor 为基座；旧数据里没有 baseRole 也落到 tutor。
 */
export function baseVoiceOfAgent(id: string, profile: AgentProfile | undefined): AgentVoice {
  if (isBuiltinAgentId(id)) return id
  const base = profile?.baseRole
  return base && (AGENT_VOICES as readonly string[]).includes(base) ? base : 'tutor'
}

/** 某层要追加的 API 组：只接受非空且不是该层固有面的组 */
export function apiAdditionsOf(profile: AgentProfile | undefined, layer: 'role' | 'work'): string[] {
  const out: string[] = []
  for (const item of profile?.apiAdditions ?? []) {
    if (!item || item.layer !== layer) continue
    const group = String(item.group ?? '').trim()
    if (!group || group === 'core' || out.includes(group)) continue
    out.push(group)
  }
  return out
}

/** 默认名兜底：外部智能体没有内置默认名，直接用 id */
export function defaultAgentNameOf(id: string): string {
  return isBuiltinAgentId(id) ? DEFAULT_AGENT_NAME[id] : id
}

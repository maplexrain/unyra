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
import type { WorkflowDefinition } from './workflow/types'
import { loadAgentSettings, saveAgentSettings, type AgentSettings } from './settings'

/**
 * role id（内置团队 role；interface 的 AgentTeamMode 仍是历史命名）：
 * - tutor       导师：主讲与协调（教学对话、大纲、画像、日程），教学主线 role；
 * - dispatcher  调度员：接收用户需求，用 chat.send 派给对应 role / 用 work 派活，交付结果——
 *               **节点宇宙与其他地方发起的工作流统一经过它路由**；
 * - examiner    出卷师：试卷命题、判分与错题讲解；
 * - designer    设计师：互动课堂课件与超级实验室；
 * - researcher  调研员：联网调研与内置浏览器实操；
 * - fixer       维修员：修复问题（目前仅解析失败的函数图像语法，用户主动触发）。
 *
 * `free` 是**无目标自由对话**的运行形态，不再作为一位团队 agent 出现在名册、置顶或提示词
 * 排行里；保留类型只为兼容历史 free-chat 会话与无目标页签。
 */
export type AgentProfileId = 'free' | 'tutor' | 'dispatcher' | 'examiner' | 'designer' | 'researcher' | 'fixer'

/** 挂在目标上的团队 role（free 不挂目标，也不再进入团队名册） */
export type AgentVoice = Exclude<AgentProfileId, 'free'>

/** 全部挂目标的 role（tutor 在前：老数据没有 voice 字段时兜到它；调度员随后——它是任务入口） */
export const AGENT_VOICES: readonly AgentVoice[] = ['tutor', 'dispatcher', 'examiner', 'designer', 'researcher', 'fixer']

/**
 * 全部团队 role 的名单（role-work 之后一个 role 一段对话，可按需带多个 work）。
 * 顺序只服务运行时遍历，界面顺序见 components/learn/agent-team/agentRoster。
 * `free` 不在名单里：自由对话不是团队 agent，不参与角色提示词与群聊点名。
 */
export const AGENT_ROLE_IDS: readonly AgentProfileId[] = [
  'tutor', 'dispatcher', 'examiner', 'designer', 'researcher', 'fixer',
]

/**
 * **内容生成**标签：注入**写作策略**（文档格式策略，见 agent/docFormat）与**学习者
 * 画像**（见 agent/userInfo）的声部——产出面向学习者的内容才需要贴合这个人；
 * 调研 / 修复类声部拿到画像只是噪声。
 */
export const CONTENT_VOICES: ReadonlySet<AgentVoice> = new Set(['tutor', 'examiner', 'designer'])

/**
 * 已退役声部的**legacy 别名**：老数据里还有它们的痕迹（确定性会话 id 的声部段、
 * 固化提示词的角色行），载入时映射到承接了其职责的现役声部——判卷官并入了出卷师。
 */
export const LEGACY_VOICE_ALIAS: Readonly<Record<string, AgentVoice>> = { grader: 'examiner' }

/** 一位智能体的独立设置。缺省字段 = 跟随默认 / 全局，见模块顶部说明 */
export interface AgentProfile {
  /** 显示名覆盖；空 / 缺省 = 默认名（自由对话 / 导师龟 / 做题龟 …） */
  name?: string
  /** 头像 id（AGENT_AVATARS 目录）；缺省 = 默认头像（各自的那只龟龟） */
  avatar?: string
  /** 一句话简介；名册副标题会优先显示它，缺省 = 注册表里的职责文案 */
  bio?: string
  /** 允许触发的工作流 id 清单（只管登记的全局 / 目标级，内置规程面由团队分工固定）；undefined = 全部可用（仅导师） */
  workflows?: string[]
  /** 增加给这位 agent 的工作流定义；与内置注册表合并，不会给别的 role 看到 */
  workflowDefs?: WorkflowDefinition[]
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
  { id: 'turtle-dispatcher', label: '经理龟' },
  { id: 'turtle-examiner', label: '做题龟' },
  { id: 'turtle-designer', label: '设计龟' },
  { id: 'turtle-researcher', label: '调研龟' },
  { id: 'turtle-fixer', label: '维修龟' },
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

/** 默认显示名（各内置 role 的默认称呼；自由对话是无目标页签，不进入名册） */
export const DEFAULT_AGENT_NAME: Record<AgentProfileId, string> = {
  free: '自由对话',
  tutor: '导师龟',
  dispatcher: '经理龟',
  examiner: '做题龟',
  designer: '设计龟',
  researcher: '调研龟',
  fixer: '维修龟',
}
export const DEFAULT_AGENT_AVATAR: Record<AgentProfileId, string> = {
  free: 'chat',
  tutor: 'turtle-tutor',
  dispatcher: 'turtle-dispatcher',
  examiner: 'turtle-examiner',
  designer: 'turtle-designer',
  researcher: 'turtle-researcher',
  fixer: 'turtle-fixer',
}

/** 内置智能体简介（设置页只读、名册副标题、api.agent.list 三处共用同一份文案） */
export const DEFAULT_AGENT_BIO: Record<AgentProfileId, string> = {
  free: '不挂目标的单人对话：直接聊天、查资料、做一次性任务，不推进学习目标。',
  tutor: '教学主线的主讲与协调者：带学习目标、讲知识、分诊需求，再派给合适的 role 或 work。',
  dispatcher: '任务入口与调度中心：接住用户需求，用 chat 对齐、用 work 派活，最后汇总交付。',
  examiner: '出卷、阅卷与错题讲解：按目标进度安排练习，盯住薄弱点反复练。',
  designer: '互动课堂与超级文档（超级实验室）：把抽象知识做成可操作、可观察的课件与实验。',
  researcher: '联网调研与浏览器实操：找资料、核事实、对比来源，最后给出可引用的结论。',
  fixer: '内容修复师：定位函数图像与内容语法的解析失败，修到能正常渲染。',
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
 *
 * 分配原则：
 * - **see / ask 是全员固定基础能力**（role 与 work 都有）：看图、结构化收集答案不按职责裁剪；
 *   delivery 只给 role，work 的交付账随 `host.send({ delivery })` 回传；
 * - 领域组只给对应的 work（exam → 出卷、classroom → 设计、browser → 调研、
 *   mcp / permission → 只有导师派出的 work）——职责拆分就是能力面拆分；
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

/** 领域 work 通用顶层原语：等待、表单、响铃与压缩交接 */
const CORE_TOP_LEVEL_ALL = ['wait', 'ask', 'tiktok', 'compact'] as const
/** 全员固定联网面：fetch（web.fetch 的别名）与看图 see，所有 work 都持有 */
const CORE_TOP_LEVEL_WEB = [...CORE_TOP_LEVEL_ALL, 'fetch', 'see'] as const

export const WORK_DOMAIN_PLANES: Record<AgentVoice, AgentApiPlane> = {
  tutor: {
    groups: [
      'node', 'memory', 'schedule', 'tmp', 'workspace', 'userInfo', 'method',
      'chip', 'delivery', 'mcp', 'ui', 'permission',
      'files', 'process', 'skill', 'video', 'project', 'work', 'chat', 'design', 'web',
    ],
    // web / fetch 是全员固定联网面；browser 仍是调研员的专属
    topLevel: CORE_TOP_LEVEL_WEB,
  },
  dispatcher: {
    // 调度员派出的 work：能现查目标结构、跑具体执行；没有自己的沟通通道
    groups: ['tmp', 'node', 'work', 'chat', 'web'],
    // 派活前要 ask 澄清；交付前要响铃提醒
    topLevel: CORE_TOP_LEVEL_WEB,
  },
  examiner: {
    groups: [
      'node', 'exam', 'tmp', 'workspace', 'userInfo', 'chip',
      'delivery', 'web', 'ui', 'files', 'project', 'work', 'chat', 'design',
    ],
    topLevel: CORE_TOP_LEVEL_WEB,
  },
  designer: {
    groups: ['node', 'tmp', 'method', 'delivery', 'classroom', 'work', 'chat', 'design', 'web'],
    // web / fetch 全员固定；课堂与实验的领域能力仍只在 design / classroom
    topLevel: CORE_TOP_LEVEL_WEB,
  },
  researcher: {
    groups: ['tmp', 'workspace', 'delivery', 'web', 'browser', 'work', 'chat'],
    topLevel: CORE_TOP_LEVEL_WEB,
  },
  fixer: {
    groups: ['node', 'tmp', 'work', 'chat', 'web'],
    topLevel: CORE_TOP_LEVEL_WEB,
  },
}

/**
 * role 层能力面：所有内置 role 只保留「对外沟通 + 对内调度 + 固定联网」所需的固定面。
 * 除固定 web 组外，领域组（exam / classroom / browser / files …）全部只在 work 面出现；
 * node 只以只读的 list / get 进 role 固定面（看树、读节点，写操作仍在 work）。
 * **see / ask / delivery / web 是全员固定基础能力**：role 也能看图、能收结构化答案、能登记交付账、
 * 能直接联网查资料；但「需要用户明确回答」时必须委派 work 走 ask 表单（见 ROLE_WORK_GUIDE），
 * role 不把当前 loop 挂在表单上。`help` 恒在场，渲染时单独补；`agent` 只提供只读名录。
 */
export const ROLE_FIXED_GROUPS = ['node', 'tmp', 'web', 'work', 'chat', 'agent', 'delivery', 'workflow'] as const
/** role 固定顶层：上下文压缩交接 + 全员基础能力 see / ask / fetch */
export const ROLE_FIXED_TOP_LEVEL = ['see', 'ask', 'compact', 'fetch'] as const

/** role 的 node 组只读：能看树、看单节点，不能改结构或正文 */
export const ROLE_NODE_READONLY_METHODS = ['list', 'get'] as const

const ROLE_API_PLANE: AgentApiPlane = {
  groups: ROLE_FIXED_GROUPS,
  topLevel: ROLE_FIXED_TOP_LEVEL,
}

export const AGENT_API_PLANES: Record<AgentVoice, AgentApiPlane> = {
  tutor: ROLE_API_PLANE,
  dispatcher: ROLE_API_PLANE,
  examiner: ROLE_API_PLANE,
  designer: ROLE_API_PLANE,
  researcher: ROLE_API_PLANE,
  fixer: ROLE_API_PLANE,
}

/**
 * 运行时 apiAllow（sandbox/execute 通道口按 `api.<名>` 的首段对账）：role 的组名 +
 * 放行的顶层函数名。'core' 只是文档展示组，运行时不存在 api.core.*，不进清单。
 */
export function agentRuntimeApiAllow(voice: AgentVoice): string[] {
  return [...AGENT_API_PLANES[voice].groups.filter((g) => g !== 'core'), ...AGENT_API_PLANES[voice].topLevel]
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
const WORK_EXCLUDED_GROUPS: ReadonlySet<string> = new Set(['work', 'chat', 'permission', 'ui', 'delivery'])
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
  const topLevel = role.topLevel.filter((n) => !WORK_EXCLUDED_TOP_LEVEL.has(n))
  // 全员固定基础能力：等、答、看、压缩、抓网页。领域面再怎么裁剪也不能缺这五项。
  for (const name of ['wait', 'ask', 'see', 'compact', 'fetch'] as const) {
    if (!topLevel.includes(name)) topLevel.push(name)
  }
  return { groups, topLevel }
}

/** 无目标自由对话的 work 面：能查网、排日程，交回自由对话；没有文档/节点面 */
export function freeWorkPlane(): AgentApiPlane {
  return {
    groups: ['tmp', 'web', 'schedule', 'task', 'host'],
    topLevel: ['wait', 'ask', 'see', 'compact', 'fetch'],
  }
}

export const WORK_API_PLANES: Record<AgentProfileId, AgentApiPlane> = {
  free: freeWorkPlane(),
  tutor: workPlaneOfRole('tutor'),
  dispatcher: workPlaneOfRole('dispatcher'),
  examiner: workPlaneOfRole('examiner'),
  designer: workPlaneOfRole('designer'),
  researcher: workPlaneOfRole('researcher'),
  fixer: workPlaneOfRole('fixer'),
}

/** work 层固定组：临时变量 + 固定联网 + 回传 role 的唯一通道（交付随 host.send 一起走） */
export const WORK_FIXED_PLANE: AgentApiPlane = {
  groups: ['tmp', 'web', 'task', 'host'],
  topLevel: ['wait', 'ask', 'see', 'compact', 'fetch'],
}

/** work 运行时 apiAllow：本 role 的 work 面 */
export function workRuntimeApiAllow(role: AgentProfileId): string[] {
  const plane = WORK_API_PLANES[role]
  return [...plane.groups.filter((g) => g !== 'core'), ...plane.topLevel]
}

/* ---------- 工作流面（role 仍可触发；work 只在 role 派活时执行） ---------- */

/**
 * **固定能力面**：所有挂目标 role**逐位都持有**的 api 组与顶层函数（AGENT_API_PLANES 求交）。
 * 它是「固定组 / 非固定组」这条分线的唯一口径，设置页的 execute 清单与系统提示词的
 * api 速查都从这里取：
 * - 固定组 = role 协作基座（tmp / work / chat / agent / delivery）+ 固定联网面（web / fetch）
 *   + 人人都有的执行控制（see / ask / compact；help 恒在场，渲染时单独补，不算交集成员）；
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
 * 每位 role 固定可触发的**内置**工作流（设置里只读、不可增删）。口径（用户定稿：工作流
 * 统一经调度员路由）：这是各 role 的**规程面**——承接调度员用 chat/work 派进来的活照规程干，
 * 不再是触发入口（触发口一律 voiceForWorkflow → 调度员）：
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
 * 工作流入口的**统一路由**（用户定稿：节点宇宙与其他地方发起的工作流统一经过调度员）：
 * 工作流轮一律起在**调度员**的会话上，调度员按自己提示词里的路由表把活 chat.send 给对应
 * role 或派给 work，等交付后向用户汇报。AGENT_WORKFLOW_PLANES 因此只是各 role 的规程面
 * （承接派单时照着干），不再是触发入口。compact 例外：压缩是当前会话的维护操作，走
 * runWorkflow 的无 voice 路径，不经调度员（把调度员的上下文压了没有意义）。
 */
export function voiceForWorkflow(_id: string): AgentVoice {
  return 'dispatcher'
}

function wfAllowOf(list: string[] | undefined): ReadonlySet<string> | null {
  if (!list) return null
  return new Set(list.map((w) => w.trim().toLowerCase()).filter(Boolean))
}

/** 显示名：profile 的非空名字覆盖，否则默认名（角色编排 / 通道称呼都走这里） */
export function agentNameOf(profile: AgentProfile | undefined, id: AgentProfileId): string {
  const v = profile?.name?.trim()
  return v || DEFAULT_AGENT_NAME[id]
}

/** 头像 id 的兜底校验：认不出的一律回默认头像 */
export function agentAvatarIdOf(profile: AgentProfile | undefined, id: AgentProfileId): string {
  const v = profile?.avatar?.trim()
  return v && AGENT_AVATARS.some((a) => a.id === v) ? v : DEFAULT_AGENT_AVATAR[id]
}

/* ---------- 读写 ---------- */

export function profileOf(settings: AgentSettings, id: AgentProfileId): AgentProfile {
  return settings.profiles?.[id] ?? {}
}

/**
 * 合并一位智能体的 profile（patch 里的 undefined 字段 = 清除该覆盖）。
 * 全部字段都被清掉时整条删除，不在设置文件里积空壳。
 */
export function updateAgentProfile(id: AgentProfileId, patch: Partial<AgentProfile>): void {
  const cur = loadAgentSettings()
  const next: AgentProfile = { ...cur.profiles?.[id], ...patch }
  const hasAny = Object.values(next).some((v) => v !== undefined)
  const profiles: Partial<Record<AgentProfileId, AgentProfile>> = { ...(cur.profiles ?? {}) }
  if (hasAny) profiles[id] = next
  else delete profiles[id]
  saveAgentSettings({ ...cur, profiles })
}

/** 整条恢复默认（删除这位智能体的全部覆盖） */
export function resetAgentProfile(id: AgentProfileId): void {
  const cur = loadAgentSettings()
  if (!cur.profiles?.[id]) return
  const profiles: Partial<Record<AgentProfileId, AgentProfile>> = { ...(cur.profiles ?? {}) }
  delete profiles[id]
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
export const FREE_AGENT_GROUPS = ['tmp', 'web', 'work', 'chat', 'agent'] as const
export const FREE_AGENT_TOP_LEVEL = ['compact', 'fetch'] as const
export const FREE_AGENT_API_ITEMS = ['web', 'work', 'chat', 'agent'] as const

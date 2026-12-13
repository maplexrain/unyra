// @vitest-environment node
import { describe, expect, it, beforeEach } from 'vitest'
import { normalizeAgentSettings, loadAgentSettings, type AgentSettings } from '../src/agent/settings'
import { buildTeacherSystem } from '../src/learn/ai/teacherSystem'
import { buildWorkSystem } from '../src/learn/ai/workSystem'
import { buildDispatcherSystem, buildExaminerSystem, buildDesignerSystem, buildNvwaSystem } from '../src/learn/ai/agentTeamSystem'
import { SHARED_AGENT_PREFIX } from '../src/learn/ai/agentSharedPrefix'
import {
  type AgentVoice,
  agentAvatarIdOf,
  agentRuntimeApiAllow,
  agentRuntimeApiMethods,
  workRuntimeApiAllow,
  CONTENT_VOICES,
  agentWfGrant,
  resolveAgentGlobal,
  updateAgentProfile,
  resetAgentProfile,
  profileOf,
  AGENT_ROLE_IDS,
  AGENT_VOICES,
  AGENT_WORKFLOW_PLANES,
  DEFAULT_AGENT_AVATAR,
  type AgentProfileId,
} from '../src/agent/agentProfile'
import { hydrateUserSettings } from '../src/lib/userSettings'
import { roleOfConversation, roleConversationId } from '../src/learn/roleWork/roles'
import { migrateConversation } from '../src/learn/compact'
import { makeModelEntry, type AiSettings } from '../src/ai/settings'

/* ---------- 归一化：profiles 白名单 ---------- */

describe('AgentSettings.profiles 归一化', () => {
  it('逐字段白名单重建：认得的字段透传、空壳不存', () => {
    const next = normalizeAgentSettings({
      profiles: {
        tutor: { name: '小导师', avatar: 'bot', bio: '  负责主讲与协调  ', effort: 'low', junk: 'x' },
        free: { name: '' },
        ghost: { name: '不认识的声部整个丢弃' },
        broken: null,
      },
    })
    expect(next.profiles?.tutor).toMatchObject({ name: '小导师', avatar: 'bot', bio: '负责主讲与协调', effort: 'low' })
    expect(next.profiles?.free).toBeUndefined()
    // profiles 现在是任意安全 id 的容器：外部智能体也住在这里，不再按内置 role 表裁剪
    expect((next.profiles as Record<string, unknown>)['ghost']).toEqual({ name: '不认识的声部整个丢弃' })
    expect((next.profiles as Record<string, unknown>)['broken']).toBeUndefined()
  })

  it('apiGroups 与旧 workflows 清单都已作废：存了也不透传', () => {
    const next = normalizeAgentSettings({
      profiles: {
        tutor: {
          apiGroups: ['web', 3, '  ', 'node'],
          workflows: ['wf_missing'],
          effort: 'ultra',
          providerId: ' p1 ',
          model: ' m1 ',
        },
      },
    })
    // execute 能力面由架构固定（全部恒开放只读）：旧版存的清单在归一化里静默作废
    expect((next.profiles?.tutor as Record<string, unknown>)['apiGroups']).toBeUndefined()
    expect((next.profiles?.tutor as Record<string, unknown>)['workflows']).toBeUndefined()
    expect(next.profiles?.tutor?.effort).toBeUndefined()
    expect(next.profiles?.tutor?.providerId).toBe(' p1 ')
    expect(next.profiles?.tutor?.model).toBe(' m1 ')
  })

  it('只剩作废字段的 profile 不再存旧壳；导师龟仍会拿到默认策略', () => {
    const next = normalizeAgentSettings({ profiles: { tutor: { apiGroups: ['web'] } } })
    expect((next.profiles?.tutor as Record<string, unknown>)['apiGroups']).toBeUndefined()
    expect(next.profiles?.tutor?.strategies?.role.length).toBeGreaterThan(0)
  })

  it('没传 profiles 时只给导师龟补默认策略，其它 Agent 保持空', () => {
    for (const raw of [{}, null]) {
      const profiles = normalizeAgentSettings(raw).profiles ?? {}
      expect(profiles.tutor?.strategies?.role.length).toBeGreaterThan(0)
      expect(profiles.examiner).toBeUndefined()
    }
  })
})

/* ---------- 读写 ---------- */

describe('agentProfile 读写', () => {
  beforeEach(async () => {
    await hydrateUserSettings(null)
  })

  it('updateAgentProfile 合并覆盖、清除字段、空壳删除', () => {
    updateAgentProfile('examiner', { name: '小出卷', avatar: 'bot' })
    expect(loadAgentSettings().profiles?.examiner).toEqual({ name: '小出卷', avatar: 'bot' })

    // undefined = 清除该覆盖；还剩 name，所以整条保留
    updateAgentProfile('examiner', { avatar: undefined })
    expect(loadAgentSettings().profiles?.examiner).toEqual({ name: '小出卷' })

    // 最后一个字段清掉 → 整条删除，不留空壳
    updateAgentProfile('examiner', { name: undefined })
    expect(loadAgentSettings().profiles?.examiner).toBeUndefined()
  })

  it('resetAgentProfile 整条恢复默认；导师龟回到内置策略', () => {
    updateAgentProfile('tutor', { effort: 'low' })
    expect(profileOf(loadAgentSettings(), 'tutor')).toMatchObject({ effort: 'low' })
    resetAgentProfile('tutor')
    expect(profileOf(loadAgentSettings(), 'tutor').effort).toBeUndefined()
    expect(profileOf(loadAgentSettings(), 'tutor').strategies?.role.length).toBeGreaterThan(0)
    // 恢复一条本来就不存在的 profile 是无害空操作
    resetAgentProfile('examiner')
    expect(loadAgentSettings().profiles?.examiner).toBeUndefined()
  })

  it('外部智能体恢复默认只清覆盖，底座（external / baseRole）必须留下', () => {
    // 外部智能体 = 目录里的一份 agent.json + 这里的底座标记：恢复默认不能把它变成没来路的一行
    updateAgentProfile('ext-x', { name: '巡山', external: true, baseRole: 'tutor', effort: 'high' })
    resetAgentProfile('ext-x')
    expect(loadAgentSettings().profiles?.['ext-x']).toEqual({ external: true, baseRole: 'tutor' })
  })

  it('agentAvatarIdOf 认不出的 id 回默认头像', () => {
    expect(agentAvatarIdOf(undefined, 'tutor')).toBe(DEFAULT_AGENT_AVATAR.tutor)
    expect(agentAvatarIdOf({ avatar: 'flask' }, 'tutor')).toBe('flask')
    expect(agentAvatarIdOf({ avatar: 'nope' }, 'tutor')).toBe(DEFAULT_AGENT_AVATAR.tutor)
  })
})

/* ---------- 运行时解析 ---------- */

const AI_BASE: AiSettings = {
  version: 3,
  providers: [
    {
      id: 'p1',
      kind: 'provider',
      label: 'P1',
      baseUrl: '',
      apiKey: 'k1',
      models: [makeModelEntry('m1', { contextWindow: 1000 }), makeModelEntry('m2')],
    },
    {
      id: 'p2',
      kind: 'custom',
      compat: 'openai',
      label: 'P2',
      baseUrl: 'https://p2.example',
      apiKey: 'k2',
      models: [makeModelEntry('m3')],
    },
  ],
  global: { providerId: 'p1', model: 'm1', effort: 'medium' },
}

describe('resolveAgentGlobal（提供商-模型-档位覆盖）', () => {
  it('无覆盖时与全局默认逐字一致', () => {
    const g = resolveAgentGlobal(AI_BASE, {})
    expect(g.provider.id).toBe('p1')
    expect(g.model).toBe('m1')
    expect(g.effort).toBe('medium')
  })

  it('显式覆盖生效：提供商 / 模型 / 档位各取各的', () => {
    const g = resolveAgentGlobal(AI_BASE, { providerId: 'p2', model: 'm3', effort: 'low' })
    expect(g.provider.id).toBe('p2')
    expect(g.model).toBe('m3')
    expect(g.effort).toBe('low')
  })

  it('只覆盖模型：提供商沿用全局，模型必须属于它', () => {
    const g = resolveAgentGlobal(AI_BASE, { model: 'm2' })
    expect(g.provider.id).toBe('p1')
    expect(g.model).toBe('m2')
    expect(g.effort).toBe('medium')
  })

  it('提供商覆盖指向不存在的 id：回落全局默认', () => {
    const g = resolveAgentGlobal(AI_BASE, { providerId: 'nope', model: 'm9' })
    expect(g.provider.id).toBe('p1')
    expect(g.model).toBe('m1')
  })

  it('模型不属于生效提供商：回落该提供商的默认模型', () => {
    const g = resolveAgentGlobal(AI_BASE, { providerId: 'p2', model: 'm1' })
    expect(g.provider.id).toBe('p2')
    expect(g.model).toBe('m3')
  })
})

/* ---------- 工作流白名单 ---------- */

describe('agentWfGrant（工作流授权面：内置规程面按分工固定 + 登记白名单只归导师）', () => {
  const settings = (profiles: AgentSettings['profiles']): AgentSettings =>
    normalizeAgentSettings({ profiles })

  it('导师：内置面 = 分工面；登记清单没配 = null（全部可用）', () => {
    const g = agentWfGrant(settings(undefined), 'tutor')
    expect(g.builtin.has('teach-node')).toBe(true)
    expect(g.builtin.has('exam')).toBe(false)
    expect(g.registered).toBeNull()
    expect(agentWfGrant(settings({ tutor: { name: 'x' } }), 'tutor').registered).toBeNull()
  })

  it('工作流不再有登记白名单：内置面仍按分工固定，认领字段一律不生效', () => {
    const g = agentWfGrant(settings({ tutor: { workflowDefs: [{ id: 'x', name: 'X', todo: [] } as never] } }), 'tutor')
    expect(g.builtin.has('teach-node')).toBe(true)
    expect(g.registered).toBeNull()
  })

  it('承接声部：内置面 = 各自分工面；登记条目一概不放（固定面）', () => {
    const examiner = agentWfGrant(settings(undefined), 'examiner')
    expect(examiner.builtin.has('exam')).toBe(true)
    expect(examiner.builtin.has('exam-grade')).toBe(true)
    expect(examiner.builtin.has('classroom')).toBe(false)
    expect(examiner.builtin.has('teach-node')).toBe(false)
    expect(examiner.registered?.size).toBe(0)
    const designer = agentWfGrant(settings(undefined), 'designer')
    expect(designer.builtin.has('classroom')).toBe(true)
    expect(designer.builtin.has('superlab')).toBe(true)
    expect(designer.builtin.has('compact')).toBe(true)
    expect(designer.builtin.has('exam')).toBe(false)
    // 调研与修复并入导师：browser-use / plot-fix 都是导师的内置规程面
    const tutor = agentWfGrant(settings(undefined), 'tutor')
    expect(tutor.builtin.has('browser-use')).toBe(true)
    expect(tutor.builtin.has('plot-fix')).toBe(true)
    expect(tutor.builtin.has('outline')).toBe(true)
    expect(agentWfGrant(settings({ examiner: { workflows: ['exam'] } }), 'examiner').registered?.size).toBe(0)
  })

  it('运行时 apiAllow：role 固定面 + 固定联网面，领域能力仍在 work', () => {
    for (const voice of AGENT_VOICES) {
      const allow = agentRuntimeApiAllow(voice)
      const fixed = ['node', 'memory', 'tmp', 'web', 'work', 'chat', 'agent', 'delivery', 'workflow', 'fileSpec']
      expect(allow.slice(0, fixed.length)).toEqual(fixed)
      // agentAdmin 只在女娲龟派出的 work 面；role 自己永远调不到
      expect(allow).not.toContain('agentAdmin')
      expect(allow).not.toContain('core')
      expect(allow).toContain('node')
      // node 组只放 list / get / search 三道只读口，fileSpec 只放清单；写操作仍然只在 work 手里
      expect(agentRuntimeApiMethods(voice)).toEqual({ fileSpec: ['list'], node: ['list', 'get', 'search'] })
      expect(allow).not.toContain('exam')
      expect(allow).not.toContain('browser')
      expect(allow).not.toContain('classroom')
      expect(allow).toContain('fetch')
      expect(allow).toContain('web')
      expect(allow).toContain('see')
      expect(allow).not.toContain('wait')
      // ask 已移交 work：前台层只调度，不阻塞等表单
      expect(allow).not.toContain('ask')
    }
    // work 面仍按 role 派生领域组（examiner 的 work 持有 exam）
    const examinerWork = buildWorkSystem('examiner')
    expect(examinerWork).toContain('#### api.exam —')
    expect(examinerWork).toContain('#### api.node —')
    // 造物面只在女娲龟的 work：role 派活，work 才有 agentAdmin
    expect(workRuntimeApiAllow('nvwa')).toContain('agentAdmin')
    expect(workRuntimeApiAllow('tutor')).not.toContain('agentAdmin')
    expect(buildWorkSystem('nvwa')).toContain('#### api.agentAdmin —')
    // 女娲龟 role 只派活，不直接调管理面；写出站规范只随 work 提示词下发
    const nvwaRole = buildNvwaSystem()
    expect(nvwaRole).toContain('派给 work')
    // 能力表会写「work 有 agentAdmin 组」，但 role 不能出现可直接调用的 api 门面名
    expect(nvwaRole).not.toContain('api.agentAdmin')
    expect(nvwaRole).not.toContain('不重写基座')
    const nvwaWork = buildWorkSystem('nvwa')
    expect(nvwaWork).toContain('女娲龟提示词编写规范')
    expect(nvwaWork).toContain('不重写基座')
    // 外部 agent 的 prompt 必须带 XML 根标签，不允许裸 Markdown 直接拼进系统提示词
    expect(nvwaWork).toContain('<role_prompt>')
    expect(nvwaWork).toContain('<work_prompt>')
    expect(nvwaWork).toContain('根标签之外不许有任何正文')
  })

  it('每个 work 都固定持有 web / fetch', () => {
    for (const voice of AGENT_VOICES) {
      const allow = workRuntimeApiAllow(voice)
      expect(allow, voice).toContain('web')
      expect(allow, voice).toContain('fetch')
      expect(allow, voice).toContain('task')
      // work 层不压缩：满了只能弃用换新，compact 只留给 role 会话
      expect(allow, voice).not.toContain('compact')
    }
  })

  it('AGENT_WORKFLOW_PLANES 是各 role 的承接规程面，调度员只有 compact', () => {
    // 规程面仍在各声部（承接工作流分发器的派单照规程干），助理龟只有 compact
    expect(AGENT_WORKFLOW_PLANES.examiner).toContain('exam')
    expect(AGENT_WORKFLOW_PLANES.examiner).toContain('exam-grade')
    expect(AGENT_WORKFLOW_PLANES.designer).toContain('superlab')
    expect(AGENT_WORKFLOW_PLANES.dispatcher).toEqual(['compact'])
    // compact 是全员内置（自动压缩不分声部）
    for (const voice of AGENT_VOICES) {
      expect(AGENT_WORKFLOW_PLANES[voice]).toContain('compact')
    }
  })
})

describe('profiles 声部 id 契约', () => {
  it('内置 role id 与默认头像齐全', () => {
    const ids: AgentProfileId[] = ['tutor', 'dispatcher', 'examiner', 'designer', 'nvwa']
    for (const id of ids) {
      expect(DEFAULT_AGENT_AVATAR[id]).toBeTruthy()
    }
    expect(AGENT_ROLE_IDS).toEqual(ids)
    // 所有声部都可直接交流；内容生成标签只给需要注入写作策略与画像的声部
    for (const id of ['tutor', 'examiner', 'designer'] as AgentVoice[]) {
      expect(CONTENT_VOICES.has(id)).toBe(true)
    }
    for (const id of ['dispatcher', 'nvwa'] as AgentVoice[]) {
      expect(CONTENT_VOICES.has(id)).toBe(false)
    }
    // 所有 role 一样：沟通 + 调度固定面，外加 see / compact / 固定联网
    const dispatcher = agentRuntimeApiAllow('dispatcher')
    expect(dispatcher).toEqual(['node', 'memory', 'tmp', 'web', 'work', 'chat', 'agent', 'delivery', 'workflow', 'fileSpec', 'see', 'compact', 'fetch'])
    expect(dispatcher).toContain('node')
    expect(dispatcher).toContain('web')
    expect(dispatcher).toContain('delivery')
    expect(dispatcher).not.toContain('ask')
  })
})

/* ---------- 系统提示词：按声部分工拼装 ---------- */

describe('系统提示词：role 只说话与调度，work 才带领域规程', () => {
  it('导师 role 提示词：身份与分诊在场，领域规程与名册枚举不在', () => {
    const text = buildTeacherSystem()
    expect(text).toContain('你是「归一 Unyra」的导师（tutor）')
    expect(text).toContain('api.chat.send')
    expect(text).toContain('api.agent.list()')
    expect(text).toContain('api.work.create')
    expect(text).not.toContain('api.team.delegate')
    expect(text).not.toContain('【开讲】教学文档生成（teach-node）')
    expect(text).not.toContain('#### api.node')
    expect(text).not.toContain('#### api.exam')
    expect(text).not.toContain('【出卷】试卷命题（exam）')
    expect(text).not.toContain('【生成课堂】课堂课件生成（classroom）')
  })

  it('助理龟 role 提示词：只写自己的调度身份，名册现查不枚举', () => {
    const text = buildDispatcherSystem()
    expect(text).toContain('助理龟（dispatcher）')
    expect(text).toContain('api.schedule')
    expect(text).toContain('api.agent.list()')
    expect(text).not.toContain('路由表')
    expect(text).not.toContain('tutor（导师龟）')
    expect(text).not.toContain('examiner（做题龟）')
    expect(text).not.toContain('designer（设计龟）')
    expect(text).not.toContain('researcher（调研龟）')
    expect(text).toContain('api.chat.send')
    expect(text).toContain('api.work.create')
    expect(text).toContain('api.work.status')
    expect(text).not.toContain('team.delegate')
    expect(text).toContain('职责边界')
    expect(text).not.toContain('【出卷】试卷命题（exam）')
    expect(text).not.toContain('【生成课堂】课堂课件生成（classroom）')
    expect(text).not.toContain('#### api.exam')
    expect(text).not.toContain('#### api.classroom')
  })

  it('承接 role 提示词：只保留人格与分工，领域能力在 work', () => {
    for (const text of [buildExaminerSystem(), buildDesignerSystem()]) {
      expect(text).toContain('api.chat.send')
      expect(text).toContain('api.work.create')
      expect(text).not.toContain('#### api.node')
      expect(text).not.toContain('#### api.exam')
      expect(text).not.toContain('#### api.classroom')
      expect(text).not.toContain('#### api.browser')
      expect(text).not.toContain('【出卷】')
      expect(text).not.toContain('【阅卷】')
      expect(text).not.toContain('【生成课堂】')
      expect(text).not.toContain('【修复函数图像】')
    }
    // 每位 work 才拿到自己的领域面；浏览器与修复面现在归导师的 work
    expect(buildWorkSystem('examiner')).toContain('#### api.exam')
    expect(buildWorkSystem('designer')).toContain('#### api.classroom')
    expect(buildWorkSystem('tutor')).toContain('#### api.browser')
    expect(buildWorkSystem('tutor')).toContain('#### api.node')
  })

  it('roleOfConversation：voice 字段 > 确定性 id 里自带的声部 > 导师（漏标愈合）', () => {
    // 老数据 / 导师对话：没有 voice 字段兜导师
    expect(roleOfConversation(undefined)).toBe('tutor')
    expect(roleOfConversation({ id: 'uuid-1', goalId: 'g', messages: [] } as never)).toBe('tutor')
    // 已退役声部（判卷官）：voice 字段与 id 段都映射到承接者命题官
    expect(roleOfConversation({ id: 'x', goalId: 'g', voice: 'grader', messages: [] } as never)).toBe('examiner')
    expect(roleOfConversation({ id: 'cv:grader:g1', goalId: 'g1', messages: [] } as never)).toBe('examiner')
    // 漏标但确定性 id 自带声部：就地愈合（真机踩过：命题官会话被归进导师桶）
    expect(roleOfConversation({ id: roleConversationId('g', 'examiner'), goalId: 'g', messages: [] } as never)).toBe('examiner')
  })

  it('调研 / 修复并入导师后，老数据的声部痕迹一律映射到导师', () => {
    // 确定性会话 id 的声部段
    expect(roleOfConversation({ id: 'cv:researcher:g1', goalId: 'g1', messages: [] } as never)).toBe('tutor')
    expect(roleOfConversation({ id: 'cv:fixer:g1', goalId: 'g1', messages: [] } as never)).toBe('tutor')
    // 已固化的老提示词签名
    const byResearchPrompt = migrateConversation({
      id: 'uuid-r',
      goalId: 'g1',
      messages: [],
      createdAt: 1,
      updatedAt: 1,
      systemPrompt: '你是软件「归一 unyra」智能体团队的调研角色（researcher）：专精联网调研与内置浏览器实操。',
    })
    expect(byResearchPrompt.voice).toBe('tutor')
    const byFixPrompt = migrateConversation({
      id: 'uuid-f',
      goalId: 'g1',
      messages: [],
      createdAt: 1,
      updatedAt: 1,
      systemPrompt: '你是软件「归一 unyra」智能体团队的内容修复角色（fixer）：专精函数图像语法修复。',
    })
    expect(byFixPrompt.voice).toBe('tutor')
    // 外部 agent 的老 baseRole 不静默丢成「无基座」
    const settings = normalizeAgentSettings({ profiles: { coach: { baseRole: 'researcher' } } })
    expect(settings.profiles?.coach?.baseRole).toBe('tutor')
  })

  it('migrateConversation 载入修复：漏标 voice 的承接会话就地补标（幂等）', () => {
    const detId = roleConversationId('g1', 'examiner')
    const healed = migrateConversation({
      id: detId,
      goalId: 'g1',
      messages: [],
      createdAt: 1,
      updatedAt: 1,
      systemPrompt: '固化提示词',
    })
    expect(healed.voice).toBe('examiner')
    // 再跑一遍幂等（字段已在）
    expect(migrateConversation(healed).voice).toBe('examiner')
    // uuid 老会话没有 voice、提示词也认不出声部：保持导师缺省
    const untouched = migrateConversation({
      id: 'uuid-2',
      goalId: 'g1',
      messages: [],
      createdAt: 1,
      updatedAt: 1,
      systemPrompt: '你是软件「归一 unyra」的智能导师助手',
    })
    expect(untouched.voice).toBeUndefined()
    // uuid 老会话 + 承接声部的固化提示词：按角色行修（中间版本漏标的口径）
    const byPrompt = migrateConversation({
      id: 'uuid-3',
      goalId: 'g1',
      messages: [],
      createdAt: 1,
      updatedAt: 1,
      systemPrompt: '## 智能体团队协作你是软件「归一 unyra」智能体团队的判卷官（grader）：专精判分与错题讲解的阅卷声部。',
    })
    expect(byPrompt.voice).toBe('examiner')
  })

  it('四位执行声部共享逐字节相同的共同前缀（SHARED_AGENT_PREFIX）', () => {
    const prompts = [buildTeacherSystem(), buildExaminerSystem(), buildDesignerSystem()]
    for (const text of prompts) {
      // 共同前缀第一位（缓存前缀必须逐字节相同），能力自述紧随其后（每个 role 不同）
      expect(text.startsWith(SHARED_AGENT_PREFIX)).toBe(true)
      expect(text).toContain('<my_capabilities>')
      expect(text.indexOf('<my_capabilities>')).toBeGreaterThan(text.indexOf(SHARED_AGENT_PREFIX))
    }
    // 共同前缀只装对六位声部逐字为真的块：执行机制 / 先查再用 /
    // 应用数据守门 / 通用纪律 / 说话方式 / 协作 / 通道 / compact 规程
    expect(SHARED_AGENT_PREFIX).toContain('### 1. 执行工具与沙箱纪律')
    expect(SHARED_AGENT_PREFIX).toContain('核心工具：`execute(description, body)`')
    expect(SHARED_AGENT_PREFIX).toContain('先查再用')
    expect(SHARED_AGENT_PREFIX).toContain('应用数据一律走速查列出的 api 组')
    expect(SHARED_AGENT_PREFIX).toContain('写操作失败不抛异常')
    expect(SHARED_AGENT_PREFIX).toContain('### 2. 通用纪律')
    expect(SHARED_AGENT_PREFIX).toContain('长会话交接摘要（`api.compact`）')
    // api 速查与交付按持有进各声部的 P1：P0 里不该出现任何组文档块与 delivery
    expect(SHARED_AGENT_PREFIX).not.toContain('#### api.')
    expect(SHARED_AGENT_PREFIX).not.toContain('### 沙箱 API 速查')
    expect(SHARED_AGENT_PREFIX).not.toContain('交付登记纪律：')
    expect(SHARED_AGENT_PREFIX).not.toContain('api.chip')
    expect(SHARED_AGENT_PREFIX).not.toContain('api.mcp')
    expect(SHARED_AGENT_PREFIX).not.toContain('api.skill')
    expect(SHARED_AGENT_PREFIX).not.toContain('api.video')
    expect(SHARED_AGENT_PREFIX).not.toContain('api.delivery.submit')
  })
})


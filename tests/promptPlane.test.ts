// @vitest-environment node
/**
 * role / work 两层的提示词暴露面对账（用户定稿）：
 * - role 只拿「对外沟通 + 对内调度 + 固定联网」的固定面（tmp / web / work / chat + compact / fetch），
 *   其他领域组、语法、工作流规程、排版配方全部不下发到 role；
 * - work 拿本 role 的领域面 + 语法 + 工作流 + 纪律，是唯一执行层。
 * 任何能力面或提示词装配改动都跑这里。
 */
import { describe, expect, it } from 'vitest'
import { buildTeacherSystem } from '../src/learn/ai/teacherSystem'
import { buildDispatcherSystem, buildExaminerSystem, buildDesignerSystem, buildResearcherSystem, buildFixerSystem } from '../src/learn/ai/agentTeamSystem'
import { buildWorkSystem } from '../src/learn/ai/workSystem'
import { SHARED_AGENT_PREFIX } from '../src/learn/ai/agentSharedPrefix'
import { AGENT_API_PLANES, FIXED_API_PLANE, type AgentProfileId, type AgentVoice } from '../src/agent/agentProfile'

const build = (v: AgentVoice): string =>
  v === 'tutor'
    ? buildTeacherSystem()
    : v === 'dispatcher'
      ? buildDispatcherSystem()
      : v === 'examiner'
        ? buildExaminerSystem()
        : v === 'designer'
          ? buildDesignerSystem()
          : v === 'researcher'
            ? buildResearcherSystem()
            : buildFixerSystem()

const ROLE_DOMAIN_GROUPS = [
  'node', 'schedule', 'workspace', 'userInfo', 'method', 'task', 'chip',
  'browser', 'mcp', 'ui', 'host', 'permission', 'files', 'process', 'skill', 'video',
  'project', 'exam', 'classroom', 'design',
]

describe('role 层：只暴露沟通与调度面', () => {
  for (const voice of ['tutor', 'dispatcher', 'examiner', 'designer', 'researcher', 'fixer'] as AgentVoice[]) {
    it(voice + ': 只有固定组与固定联网面，没有其他领域组', () => {
      const text = build(voice)
      const held = AGENT_API_PLANES[voice].groups
      expect(held).toEqual(['node', 'memory', 'tmp', 'web', 'work', 'chat', 'agent', 'delivery', 'workflow'])
      // ask 已从 role 面移除（前台层不阻塞等表单，见 2026-12-02 架构优化）
      expect(AGENT_API_PLANES[voice].topLevel).toEqual(['see', 'compact', 'fetch'])
      for (const g of held) expect(text).toContain('api.' + g)
      for (const g of ROLE_DOMAIN_GROUPS) {
        expect(text, voice + ' 不该出现 ' + g).not.toContain('#### api.' + g + ' —')
      }
      // role 的对外通道与派活面恒在
      expect(text).toContain('api.work.list')
      expect(text).toContain('api.chat.send')
      // 角色 prompt 不再背执行规程、语法与排版配方
      expect(text).not.toContain('【开讲】')
      expect(text).not.toContain('【出卷】试卷命题')
      expect(text).not.toContain('【生成课堂】课堂课件生成')
      expect(text).not.toContain('【修复函数图像】Plot')
      expect(text).not.toContain('### 2. 结构化组件')
      expect(text).not.toContain('```plot')
      expect(text).not.toContain('### 非固定组（本 role 专属）')
    })
  }

  it('researcher / fixer 的 role 也固定持有交付登记（不再只在 work 面）', () => {
    expect(buildResearcherSystem()).toContain('`api.delivery`（交付登记）')
    expect(buildFixerSystem()).toContain('`api.delivery`（交付登记）')
    expect(buildResearcherSystem()).toContain('submit({ files?, sources? })')
    expect(buildFixerSystem()).toContain('submit({ files?, sources? })')
    expect(buildResearcherSystem()).toContain('交付登记纪律')
    expect(buildFixerSystem()).toContain('交付登记纪律')
  })

  it('role 固定面是所有挂目标 role 的交集：node / memory / tmp / web / work / chat / agent / delivery / workflow + see / fetch / compact', () => {
    expect(FIXED_API_PLANE.groups).toEqual(['node', 'memory', 'tmp', 'web', 'work', 'chat', 'agent', 'delivery', 'workflow'])
    expect(FIXED_API_PLANE.topLevel).toEqual(['see', 'compact', 'fetch'])
  })
})

describe('work 层：领域能力、语法与规程都在这里', () => {
  for (const role of ['tutor', 'dispatcher', 'examiner', 'designer', 'researcher', 'fixer'] as AgentProfileId[]) {
    it(role + ': work 提示词带本 role 的领域面', () => {
      const text = buildWorkSystem(role)
      expect(text).toContain('你是所属 Agent 的内部工作会话（work）')
      expect(text).toContain('api.host.send')
      // tutor work 要有 node / workspace；examiner work 要有 exam；designer 要有 classroom
      if (role === 'tutor') {
        expect(text).toContain('#### api.node —')
        expect(text).toContain('#### api.workspace —')
      }
      if (role === 'examiner') expect(text).toContain('#### api.exam —')
      if (role === 'designer') expect(text).toContain('#### api.classroom —')
      if (role === 'researcher') {
        expect(text).toContain('#### api.browser —')
        expect(text).toContain('`fetch(url')
      }
    })
  }

  it('每个 work 都固定持有 web 与 fetch', () => {
    for (const role of ['tutor', 'dispatcher', 'examiner', 'designer', 'researcher', 'fixer'] as AgentProfileId[]) {
      const text = buildWorkSystem(role)
      expect(text, role).toContain('#### api.web —')
      expect(text, role).toContain('api.web.search')
      expect(text, role).toContain('fetch(url')
    }
  })

  it('每个 work 都固定持有 see / ask / host；交付并入 host.send，不再有独立 delivery 组', () => {
    for (const role of ['tutor', 'dispatcher', 'examiner', 'designer', 'researcher', 'fixer'] as AgentProfileId[]) {
      const text = buildWorkSystem(role)
      expect(text, role).not.toContain('#### api.delivery —')
      expect(text, role).toContain('#### api.host —')
      expect(text, role).toContain('host.send({ text, delivery?')
      expect(text).toContain('see(url |')
      expect(text).toContain('ask({ title?, questions })')
      expect(text).toContain('借用所属 role 的身份')
    }
  })

  it('每个 work 固定持有 task；工作流规程不再进系统提示词', () => {
    for (const role of ['tutor', 'dispatcher', 'examiner', 'designer', 'researcher', 'fixer'] as AgentProfileId[]) {
      const text = buildWorkSystem(role)
      expect(text, role).toContain('#### api.task —')
      expect(text, role).toContain('task.submit')
      expect(text, role).not.toContain('【修复函数图像】')
      expect(text, role).not.toContain('【生成课堂】')
      expect(text, role).not.toContain('【阅卷】')
      expect(text, role).not.toContain('<workflow_procedures>')
    }
  })

  it('排版配方与组件目录只在内容类 work；领域围栏语法不再静态在场', () => {
    for (const role of ['tutor', 'examiner', 'designer'] as AgentProfileId[]) {
      const text = buildWorkSystem(role)
      expect(text).toContain('### 2. 结构化组件')
      expect(text).toContain('api.design.component.list')
      expect(text).toContain('Plot')
      expect(text).not.toContain('```plot')
    }
    for (const role of ['dispatcher', 'researcher', 'fixer'] as AgentProfileId[]) {
      expect(buildWorkSystem(role)).not.toContain('### 2. 结构化组件')
    }
  })
})

describe('装配顺序与缓存前缀', () => {
  it('共同前缀永远在最前（缓存命中优先），能力自述紧随其后，再是身份定位', () => {
    // 段边界是 `\n\n`：基座正文里也提到过 `<my_capabilities>`（指路用），不能拿裸 indexOf 判序
    for (const voice of ['tutor', 'dispatcher', 'examiner', 'designer', 'researcher', 'fixer'] as AgentVoice[]) {
      const text = build(voice)
      // 缓存是前缀匹配：逐字节相同的共同前缀必须第一位，否则每个 role 各起一个新前缀
      expect(text.startsWith(SHARED_AGENT_PREFIX)).toBe(true)
      const fixedAt = text.indexOf('### 沙箱 API 速查')
      const capsAt = text.indexOf('\n\n<my_capabilities>')
      const roleAt = text.indexOf('<identity>')
      expect(fixedAt).toBeGreaterThan(text.indexOf(SHARED_AGENT_PREFIX))
      expect(capsAt).toBeGreaterThan(fixedAt)
      expect(roleAt).toBeGreaterThan(capsAt)
      expect(text).not.toContain('### 非固定组（本 role 专属）')
    }
  })

  it('固定组段六位 role 逐字节一致', () => {
    const fixedOf = (text: string): string => {
      const start = text.indexOf('### 沙箱 API 速查')
      const stop = text.indexOf('\n\n<my_capabilities>')
      return text.slice(start, stop)
    }
    const baseline = fixedOf(buildTeacherSystem())
    for (const voice of ['dispatcher', 'examiner', 'designer', 'researcher', 'fixer'] as AgentVoice[]) {
      expect(fixedOf(build(voice)), voice).toBe(baseline)
    }
  })
})

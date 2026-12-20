// @vitest-environment node
/**
 * Prompt exposure-plane reconciliation for the role / work layers (finalized by the user):
 * - role gets only the fixed planes of "external communication + internal dispatch + fixed networking" (tmp / web / work / chat + compact / fetch),
 *   all other domain groups, syntax, workflow rules, and layout recipes are not dispatched to role;
 * - work gets this role's domain planes + syntax + workflow + discipline; it is the only execution layer.
 * Run here for any capability-plane or prompt-assembly change.
 */
import { describe, expect, it } from 'vitest'
import { buildTeacherSystem } from '../src/learn/ai/teacherSystem'
import { buildDispatcherSystem, buildExaminerSystem, buildDesignerSystem } from '../src/learn/ai/agentTeamSystem'
import { buildWorkSystem } from '../src/learn/ai/workSystem'
import { SHARED_AGENT_PREFIX } from '../src/learn/ai/agentSharedPrefix'
import { AGENT_API_PLANES, FIXED_API_PLANE, type AgentProfileId, type AgentVoice } from '../src/agent/agentProfile'

const ROLE_SYSTEM: Record<Exclude<AgentVoice, 'nvwa'>, string> = {
  tutor: buildTeacherSystem(),
  dispatcher: buildDispatcherSystem(),
  examiner: buildExaminerSystem(),
  designer: buildDesignerSystem(),
}
/** Nvwa is not in the roster yet; its prompt is not reconciled in this file */
const build = (v: AgentVoice): string => {
  if (v === 'nvwa') throw new Error('nvwa 的提示词不在 promptPlane 的对账面里')
  return ROLE_SYSTEM[v]
}

/** Active goal-bound roles (nvwa is not in the roster yet; its prompt is not reconciled here) */
const ROSTER_VOICES: readonly AgentProfileId[] = ['tutor', 'dispatcher', 'examiner', 'designer']

const ROLE_DOMAIN_GROUPS = [
  'node', 'schedule', 'userInfo', 'method', 'task', 'chip',
  'browser', 'mcp', 'ui', 'host', 'files', 'process', 'skill', 'video',
  'exam', 'classroom', 'design',
]

describe('role 层：只暴露沟通与调度面', () => {
  for (const voice of ['tutor', 'dispatcher', 'examiner', 'designer'] as AgentVoice[]) {
    it(voice + ': 只有固定组与固定联网面，没有其他领域组', () => {
      const text = build(voice)
      const held = AGENT_API_PLANES[voice].groups
      expect(held).toEqual(['node', 'memory', 'tmp', 'web', 'work', 'chat', 'agent', 'delivery', 'workflow', 'fileSpec', 'setting', 'agentSchedule'])
      // ask has been removed from the role plane (the front layer does not block on a form; see the 2026-12-02 architecture cleanup)
      expect(AGENT_API_PLANES[voice].topLevel).toEqual(['see', 'compact', 'fetch'])
      for (const g of held) expect(text).toContain('api.' + g)
      for (const g of ROLE_DOMAIN_GROUPS) {
        expect(text, voice + ' 不该出现 ' + g).not.toContain('#### api.' + g + ' —')
      }
      // The role's external channel and dispatch planes are always present
      expect(text).toContain('api.work.list')
      expect(text).toContain('api.chat.send')
      // Setting module center is open to the role as well
      expect(text).toContain('`api.setting`')
      // The role prompt no longer carries execution rules, syntax, or layout recipes
      expect(text).not.toContain('【开讲】')
      expect(text).not.toContain('【出卷】试卷命题')
      expect(text).not.toContain('【生成课堂】课堂课件生成')
      expect(text).not.toContain('【修复函数图像】Plot')
      expect(text).not.toContain('### 2. Structured components')
      expect(text).not.toContain('```plot')
      expect(text).not.toContain('### 非固定组（本 role 专属）')
    })
  }

  it('每位 role 都固定持有交付登记（不再只在 work 面）', () => {
    for (const voice of ROSTER_VOICES) {
      const text = build(voice)
      expect(text, voice).toContain('`api.delivery` (delivery registration)')
      expect(text, voice).toContain('submit({ files?, sources? })')
      expect(text, voice).toContain('Delivery registration discipline')
    }
  })

  it('role 固定面是所有挂目标 role 的交集：node / memory / tmp / web / work / chat / agent / delivery / workflow + see / fetch / compact', () => {
    expect(FIXED_API_PLANE.groups).toEqual(['node', 'memory', 'tmp', 'web', 'work', 'chat', 'agent', 'delivery', 'workflow', 'fileSpec', 'setting', 'agentSchedule'])
    expect(FIXED_API_PLANE.topLevel).toEqual(['see', 'compact', 'fetch'])
  })
})

describe('work 层：领域能力、语法与规程都在这里', () => {
  for (const role of ['tutor', 'dispatcher', 'examiner', 'designer'] as AgentProfileId[]) {
    it(role + ': work 提示词带本 role 的领域面', () => {
      const text = buildWorkSystem(role)
      expect(text).toContain('You are the internal working session (work) of the owning Agent')
      expect(text).toContain('api.host.send')
      // tutor work should include node / workspace; examiner work should include exam; designer should include classroom
      if (role === 'tutor') {
        expect(text).toContain('#### api.node —')
        expect(text).toContain('#### api.files —')
      }
      if (role === 'examiner') expect(text).toContain('#### api.exam —')
      if (role === 'designer') expect(text).toContain('#### api.classroom —')
      // the browser surface merges into the tutor's work together with the research role
      if (role === 'tutor') {
        expect(text).toContain('#### api.browser —')
        expect(text).toContain('`fetch(url')
      }
    })
  }

  it('每个 work 都固定持有 web 与 fetch', () => {
    for (const role of ['tutor', 'dispatcher', 'examiner', 'designer'] as AgentProfileId[]) {
      const text = buildWorkSystem(role)
      expect(text, role).toContain('#### api.web —')
      expect(text, role).toContain('`fetch(url | { url })` | `search(')
      expect(text, role).toContain('fetch(url')
    }
  })

  it('每个 work 都固定持有 see / ask / host；交付并入 host.send，不再有独立 delivery 组', () => {
    for (const role of ['tutor', 'dispatcher', 'examiner', 'designer'] as AgentProfileId[]) {
      const text = buildWorkSystem(role)
      expect(text, role).not.toContain('#### api.delivery —')
      expect(text, role).toContain('#### api.host —')
      expect(text, role).toContain('send({ text, kind?, internalNotes?, handoff?, delivery?, messageId?, extra? })')
      expect(text).toContain('see(url |')
      expect(text).toContain('ask({ title?, questions })')
      expect(text).toContain("borrowing the owning role's identity")
    }
  })

  it('每个 work 固定持有 task；工作流规程不再进系统提示词', () => {
    for (const role of ['tutor', 'dispatcher', 'examiner', 'designer'] as AgentProfileId[]) {
      const text = buildWorkSystem(role)
      expect(text, role).toContain('#### api.task —')
      expect(text, role).toContain('task.submit')
      // Setting module center is open to work as well
      expect(text, role).toContain('#### api.setting —')
      expect(text, role).toContain('`set(id, options, description?)`')
      expect(text, role).not.toContain('【修复函数图像】')
      expect(text, role).not.toContain('【生成课堂】')
      expect(text, role).not.toContain('【阅卷】')
      expect(text, role).not.toContain('<workflow_procedures>')
    }
  })

  it('排版配方与组件目录只在内容类 work；领域围栏语法不再静态在场', () => {
    for (const role of ['tutor', 'examiner', 'designer'] as AgentProfileId[]) {
      const text = buildWorkSystem(role)
      expect(text).toContain('### 2. Structured components')
      expect(text).toContain('api.design.component.list')
      expect(text).toContain('Plot')
      expect(text).not.toContain('```plot')
    }
    for (const role of ['dispatcher', ] as AgentProfileId[]) {
      expect(buildWorkSystem(role)).not.toContain('### 2. Structured components')
    }
  })
})

describe('装配顺序与缓存前缀', () => {
  it('共同前缀永远在最前（缓存命中优先），能力自述紧随其后，再是身份定位', () => {
    // segment boundaries are `\n\n`: the base body also mentions `<my_capabilities>` (a pointer), so a bare indexOf must not be used to judge order
    for (const voice of ['tutor', 'dispatcher', 'examiner', 'designer'] as AgentVoice[]) {
      const text = build(voice)
      // the cache matches by prefix: the byte-identical shared prefix must come first, otherwise every role starts a new prefix
      expect(text.startsWith(SHARED_AGENT_PREFIX)).toBe(true)
      const fixedAt = text.indexOf('### Sandbox API quick reference')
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
      const start = text.indexOf('### Sandbox API quick reference')
      const stop = text.indexOf('\n\n<my_capabilities>')
      return text.slice(start, stop)
    }
    const baseline = fixedOf(buildTeacherSystem())
    for (const voice of ['dispatcher', 'examiner', 'designer'] as AgentVoice[]) {
      expect(fixedOf(build(voice)), voice).toBe(baseline)
    }
  })
})

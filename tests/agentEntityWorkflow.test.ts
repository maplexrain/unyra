import { describe, expect, it } from 'vitest'
import { normalizeAgentSettings } from '../src/agent/settings'
import { agentOwningWorkflow, workflowDispatcherIndex, workflowsOfAgent } from '../src/agent/workflow/registry'
import { agentEntityOf } from '../src/agent/entity'
import { createWorkflowReadOps } from '../src/agent/workflow/read'
import type { WorkflowDefinition } from '../src/agent/workflow/types'

const custom: WorkflowDefinition = {
  id: 'global-demo',
  name: '实体示例',
  description: '挂在 Agent 实体上的自定义工作流',
  params: [{ name: 'topic', description: '主题' }],
  todoList: ['处理 {{topic}}'],
}

describe('工作流：挂在 Agent 实体上并由分发器建立索引', () => {
  it('内置工作流按基座 role 分给对应实体，不再有独立全局清单', () => {
    const s = normalizeAgentSettings({})
    const index = workflowDispatcherIndex(s)
    expect(index.get('learning-path')?.agentId).toBe('tutor')
    expect(index.get('classroom')?.agentId).toBe('designer')
    expect(index.get('exam-paper')?.agentId).toBe('examiner')
    expect(workflowsOfAgent(s, 'tutor').map((w) => w.id)).toContain('learning-path')
    expect(workflowsOfAgent(s, 'examiner').map((w) => w.id)).not.toContain('learning-path')
  })

  it('自定义工作流直接写在 profile.workflowDefs，载入即成为实体持有项与索引项', () => {
    const s = normalizeAgentSettings({ profiles: { tutor: { workflowDefs: [custom] } } })
    expect(workflowsOfAgent(s, 'tutor').map((w) => w.id)).toContain('global-demo')
    expect(agentOwningWorkflow(s, 'global-demo')).toBe('tutor')
  })

  it('同一 id 不会因为别的 Agent 也登记就抢走已有索引项', () => {
    const s = normalizeAgentSettings({
      profiles: {
        tutor: { workflowDefs: [custom] },
        examiner: { workflowDefs: [custom] },
      },
    })
    expect(agentOwningWorkflow(s, 'global-demo')).toBe('tutor')
    expect(workflowsOfAgent(s, 'examiner').map((w) => w.id)).toContain('global-demo')
  })

  it('role 的 workflow 只读面绑定实体：能看到内置规程面与自己的自定义工作流', () => {
    const s = normalizeAgentSettings({ profiles: { tutor: { workflowDefs: [custom] } } })
    const entity = agentEntityOf(s, 'tutor', { long: [], work: {} })
    const ops = createWorkflowReadOps(entity)
    expect(ops.list().map((w) => w.id)).toEqual(expect.arrayContaining(['learning-path', 'global-demo']))
    expect(ops.get('global-demo')?.name).toBe('实体示例')
  })

  it('AgentEntity 同时携带记忆与工作流，是 role 层唯一入口', () => {
    const s = normalizeAgentSettings({})
    const entity = agentEntityOf(s, 'tutor', { long: [], work: { g1: [] } })
    expect(entity.name).toBe('导师龟')
    expect(entity.memory.work.g1).toEqual([])
    expect(entity.workflowIds).toContain('learning-path')
  })

  it('外部智能体创建即空白，只持有自己的定义、不继承基座 role 的内置工作流', () => {
    const s = normalizeAgentSettings({
      profiles: {
        'ext-demo': { name: '示例外部体', external: true, workflowDefs: [custom] },
      },
    })
    const entity = agentEntityOf(s, 'ext-demo', { long: [], work: {} })
    expect(entity.workflowIds).not.toContain('learning-path')
    expect(entity.workflowIds).toContain('global-demo')
  })
})

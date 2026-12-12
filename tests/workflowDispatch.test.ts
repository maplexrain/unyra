/**
 * 工作流分发器：旧 instruction id 必须对齐到实体工作流 id，再从实体索引里找到承接 Agent。
 * 这是「所有外部工作流统一经分发器」的核心，不依赖界面调用方自己传 voice。
 */
import { describe, expect, it } from 'vitest'
import { normalizeAgentSettings } from '../src/agent/settings'
import { resolveWorkflowDispatch } from '../src/learn/roleWork/workflowDispatch'

describe('workflow dispatcher', () => {
  it('旧 instruction id 按实体索引派给对应 Agent', () => {
    const settings = normalizeAgentSettings({})
    expect(resolveWorkflowDispatch('teach-node', settings)?.agentId).toBe('tutor')
    expect(resolveWorkflowDispatch('outline', settings)?.agentId).toBe('tutor')
    expect(resolveWorkflowDispatch('outline-guide', settings)?.agentId).toBe('tutor')
    expect(resolveWorkflowDispatch('exam', settings)?.agentId).toBe('examiner')
    expect(resolveWorkflowDispatch('exam-grade', settings)?.agentId).toBe('examiner')
    expect(resolveWorkflowDispatch('classroom', settings)?.agentId).toBe('designer')
    expect(resolveWorkflowDispatch('superlab', settings)?.agentId).toBe('designer')
    // 调研与修复并入导师：浏览器与修图规程现在挂在导师名下
    expect(resolveWorkflowDispatch('browser-use', settings)?.agentId).toBe('tutor')
    expect(resolveWorkflowDispatch('plot-fix', settings)?.agentId).toBe('tutor')
    expect(resolveWorkflowDispatch('images-to-pdf', settings)?.agentId).toBe('tutor')
  })

  it('实体自有工作流按 id 进入分发索引', () => {
    const settings = normalizeAgentSettings({
      profiles: {
        tutor: {
          workflowDefs: [
            { id: 'custom-flow', name: '自定义流程', description: '', params: [], todoList: ['做一件事'] },
          ],
        },
      },
    })
    expect(resolveWorkflowDispatch('custom-flow', settings)).toEqual({
      registeredId: 'custom-flow',
      agentId: 'tutor',
    })
  })

  it('未登记或没有承接声部时返回 null，调度员不会误接', () => {
    const settings = normalizeAgentSettings({})
    expect(resolveWorkflowDispatch('wf_not_registered', settings)).toBeNull()
    expect(resolveWorkflowDispatch('compact', settings)).toBeNull()
  })
})

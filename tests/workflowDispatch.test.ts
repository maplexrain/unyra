/**
 * Workflow dispatcher: legacy instruction ids must be aligned to entity workflow ids,
 * then the receiving Agent is found from the entity index. This is the core of "all
 * external workflows go through the dispatcher" and does not rely on the UI caller
 * passing voice itself.
 */
import { describe, expect, it } from 'vitest'
import { normalizeAgentSettings } from '../src/agent/settings'
import { resolveWorkflowDispatch } from '../src/learn/roleWork/workflowDispatch'

describe('workflow dispatcher', () => {
  it('旧 instruction id 按实体索引派给对应 Agent', () => {
    const settings = normalizeAgentSettings({})
    expect(resolveWorkflowDispatch('teach-node', settings)?.agentId).toBe('tutor')
    expect(resolveWorkflowDispatch('outline', settings)?.agentId).toBe('tutor')
    expect(resolveWorkflowDispatch('exam', settings)?.agentId).toBe('examiner')
    expect(resolveWorkflowDispatch('exam-grade', settings)?.agentId).toBe('examiner')
    expect(resolveWorkflowDispatch('classroom', settings)?.agentId).toBe('designer')
    expect(resolveWorkflowDispatch('superlab', settings)?.agentId).toBe('designer')
    // Research and fix merged into the tutor: browser and image-fix procedures now sit under the tutor
    expect(resolveWorkflowDispatch('browser-use', settings)?.agentId).toBe('tutor')
    expect(resolveWorkflowDispatch('plot-fix', settings)?.agentId).toBe('tutor')
    expect(resolveWorkflowDispatch('images-to-pdf', settings)?.agentId).toBe('tutor')
  })

  it('shared file-content workflow routes to the explicit owner role by file spec', () => {
    const settings = normalizeAgentSettings({})
    expect(resolveWorkflowDispatch('file-content', settings, 'designer')?.agentId).toBe('designer')
    expect(resolveWorkflowDispatch('file-content', settings, 'examiner')?.agentId).toBe('examiner')
    // A role that does not own the workflow falls back to the registry index owner.
    expect(resolveWorkflowDispatch('file-content', settings, 'tutor')?.agentId).toBe('examiner')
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

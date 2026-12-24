// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { useWorkflowStarters } from '../src/components/learn/workspace/useWorkflowStarters'
import { emptyLearnStore } from '../src/learn/store/empty'
import type { LearnStore } from '../src/learn/types'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

function runHook<T>(hookFn: () => T): T {
  let value!: T
  function Component() {
    value = hookFn()
    return null
  }
  const div = document.createElement('div')
  const root = createRoot(div)
  act(() => {
    root.render(React.createElement(Component))
  })
  return value
}

describe('useWorkflowStarters: startOutline', () => {
  it('点击生成学习结构：为目标节点启动大纲工作流，并给出 Toast', () => {
    const baseStore: LearnStore = {
      ...emptyLearnStore(),
      goals: [{ id: 'g1', title: '学习高等数学', question: '学习高等数学', rootNodeId: null, createdAt: 1, updatedAt: 1 }],
      nodes: {
        n1: { id: 'n1', goalId: 'g1', kind: 'doc', title: '高等数学导论', createdAt: 1, updatedAt: 1, data: { teaching: '', description: '', status: 'learning', annotationIds: [], origin: 'user' } },
      },
      edges: [],
    }
    const runWorkflow = vi.fn()
    const onToast = vi.fn()
    const onOpenSettings = vi.fn()

    const starters = runHook(() =>
      useWorkflowStarters({
        getLatest: () => baseStore,
        set: vi.fn(),
        onToast,
        onOpenSettings,
        agent: { runWorkflow } as any,
        hasKey: true,
        providerName: 'DeepSeek',
        activeNode: null,
        activeNodeId: null,
        activeGoal: baseStore.goals[0],
        activeGoalId: 'g1',
        store: baseStore,
        setCreating: vi.fn(),
      }),
    )

    // Invoke the target node's "generate outline"
    starters.startOutline('n1')

    // Verify runWorkflow was called successfully
    expect(runWorkflow).toHaveBeenCalledTimes(1)
    const [wfId, opts] = runWorkflow.mock.calls[0]
    expect(wfId).toBe('outline')
    expect(opts.params.target).toBe('n1')
    expect(opts.nodeId).toBe('n1')

    // Verify a Toast message was shown
    expect(onToast).toHaveBeenCalledWith(expect.stringContaining('高等数学导论'))
  })

  it('未配置 API Key 时阻断并弹出设置，不启动工作流', () => {
    const runWorkflow = vi.fn()
    const onToast = vi.fn()
    const onOpenSettings = vi.fn()
    const store: LearnStore = {
      ...emptyLearnStore(),
      goals: [{ id: 'g1', title: '学习高等数学', question: '学习高等数学', rootNodeId: 'n1', createdAt: 1, updatedAt: 1 }],
      nodes: {
        n1: { id: 'n1', goalId: 'g1', kind: 'doc', title: '高等数学导论', createdAt: 1, updatedAt: 1, data: { teaching: '', description: '', status: 'learning', annotationIds: [], origin: 'user' } },
      },
      edges: [],
    }

    const starters = runHook(() =>
      useWorkflowStarters({
        getLatest: () => store,
        set: vi.fn(),
        onToast,
        onOpenSettings,
        agent: { runWorkflow } as any,
        hasKey: false,
        providerName: 'OpenAI',
        activeNode: null,
        activeNodeId: null,
        activeGoal: store.goals[0],
        activeGoalId: 'g1',
        store,
        setCreating: vi.fn(),
      }),
    )

    starters.startOutline('n1')
    expect(runWorkflow).not.toHaveBeenCalled()
    expect(onOpenSettings).toHaveBeenCalled()
    expect(onToast).toHaveBeenCalledWith(expect.stringContaining('API Key'))
  })

  it('文件化课堂壳启动生成：docId 取最近文档，classroomId 才是课堂壳', () => {
    const baseStore: LearnStore = {
      ...emptyLearnStore(),
      goals: [{ id: 'g1', title: '无穷小', question: '无穷小', rootNodeId: 'd1', createdAt: 1, updatedAt: 1 }],
      nodes: {
        d1: {
          id: 'd1',
          goalId: 'g1',
          kind: 'doc',
          title: '无穷小与等价无穷小代换',
          createdAt: 1,
          updatedAt: 1,
          data: {
            teaching: '等价定义与必背清单',
            description: '',
            status: 'learning',
            annotationIds: [],
            origin: 'user',
          },
        } as any,
        f1: {
          id: 'f1',
          goalId: 'g1',
          kind: 'file',
          title: '新课堂',
          createdAt: 1,
          updatedAt: 1,
          data: {
            fileKind: 'local',
            url: '@files/新课堂.lesson.xml',
            pathBound: true,
            viewer: 'classroom',
            viewerMeta: { scenes: 0 },
          },
        } as any,
      },
      edges: [{ from: 'd1', to: 'f1', createdAt: 1 }],
    }
    const runWorkflow = vi.fn()
    const starters = runHook(() =>
      useWorkflowStarters({
        getLatest: () => baseStore,
        set: vi.fn(),
        onToast: vi.fn(),
        onOpenSettings: vi.fn(),
        agent: { runWorkflow } as any,
        hasKey: true,
        providerName: 'DeepSeek',
        activeNode: null,
        activeNodeId: null,
        activeGoal: baseStore.goals[0],
        activeGoalId: 'g1',
        store: baseStore,
        setCreating: vi.fn(),
      }),
    )

    starters.startGenerateClassroom('f1')

    expect(runWorkflow).toHaveBeenCalledWith('classroom', {
      nodeId: 'd1',
      claimNodeId: 'f1',
      params: { docId: 'd1', classroomId: 'f1' },
    })
  })
})



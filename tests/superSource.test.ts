import { describe, expect, it, vi } from 'vitest'
import { emptyLearnStore } from '../src/learn/store/empty'
import { openViewerSourceInTab } from '../src/components/learn/workspace/superSource'
import type { LearnStore } from '../src/learn/types'
import type { NodeRecord } from '../src/learn/v4/types'

function storeWithSuper(): LearnStore {
  const file: NodeRecord<'file'> = {
    id: 'f1',
    goalId: 'g1',
    kind: 'file',
    title: '实验',
    createdAt: 1,
    updatedAt: 1,
    data: { fileKind: 'local', url: '@files/实验.sdoc.html', viewer: 'superdoc' },
  }
  return {
    ...emptyLearnStore(),
    nodes: { f1: file },
    docArea: {
      groups: [
        {
          id: 'g1',
          tabs: [{ id: 's:f1', ref: { kind: 'super', nodeId: 'f1' }, createdAt: 1 }],
          active: 's:f1',
        },
      ],
      focus: 'g1',
      closed: [],
      tabOwners: {},
    } as unknown as LearnStore['docArea'],
  }
}

describe('openViewerSourceInTab', () => {
  it('超级文档进入编辑模式时打开底层文件的源码页签，而不是把 viewer 页签设为 source', () => {
    const openTab = vi.fn()
    const handled = openViewerSourceInTab(storeWithSuper(), 's:f1', 'source', openTab)
    expect(handled).toBe(true)
    expect(openTab).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'local',
        fileNodeId: 'f1',
        title: '实验',
        path: expect.stringContaining('实验.sdoc.html'),
      }),
      'source',
    )
  })

  it('非 source 请求或普通页签交回原有切换逻辑', () => {
    const openTab = vi.fn()
    expect(openViewerSourceInTab(storeWithSuper(), 's:f1', 'preview', openTab)).toBe(false)
    expect(openViewerSourceInTab(storeWithSuper(), 'missing', 'source', openTab)).toBe(false)
    expect(openTab).not.toHaveBeenCalled()
  })
})
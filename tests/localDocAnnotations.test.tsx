// @vitest-environment happy-dom
/**
 * Annotation layer for local text files: when unbound it writes to localStorage; once
 * bound it writes to the file node, moving the local copy onto the node at the moment
 * of binding.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React, { act, useState, type Dispatch, type SetStateAction } from 'react'
import { createRoot } from 'react-dom/client'
import type { Annotation, LearnStore } from '../src/learn/types'
import { annotationsOfNode, replaceNodeAnnotations } from '../src/learn/knowledgeAnnotations'
import {
  loadLocalDocAnnotations,
  saveLocalDocAnnotations,
  useLocalDocAnnotations,
} from '../src/components/learn/localDocAnnotations'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const PATH = 'E:/docs/test.md'
const OTHER_PATH = 'E:/docs/other.md'

const baseAnnotation: Annotation = {
  id: 'a1',
  term: '连续',
  body: '函数的连续性',
  kind: 'note',
  anchor: { type: 'doc', start: 0, end: 2, quote: '连续' },
}

beforeEach(() => {
  localStorage.clear()
  actionsRef = null
  currentAnnotations = []
  roundtripRef = null
  roundtripWrites.value = 0
})

/** Probe: exposes the hook's saveAnnotation for external calls */
let saveRef: ((term: string, body: string) => void) | null = null
let countRef = { value: 0 }
let actionsRef: ReturnType<typeof useLocalDocAnnotations> | null = null
let currentAnnotations: Annotation[] = []
let roundtripRef: RoundtripSnapshot | null = null
let roundtripWrites = { value: 0 }

function Probe(props: {
  path: string
  fileNodeId?: string
  nodeAnnotations?: Annotation[]
  onUpdateNode?: (patch: { annotations?: Annotation[] }) => void
}) {
  const result = useLocalDocAnnotations(props)
  const { annotations, saveAnnotation } = result
  actionsRef = result
  currentAnnotations = annotations
  saveRef = (term, body) => saveAnnotation(term, body)
  countRef.value = annotations.length
  return React.createElement('div', null, String(annotations.length))
}

interface RoundtripSnapshot {
  store: LearnStore
  annotations: Annotation[]
  setStore: Dispatch<SetStateAction<LearnStore>>
}

function makeRoundtripStore(): LearnStore {
  const node = (id: string) => ({
    id,
    goalId: 'goal-1',
    kind: 'file',
    title: id + '.md',
    data: {},
    createdAt: 1,
    updatedAt: 1,
  })
  return {
    version: 2,
    nodes: { 'node-1': node('node-1'), 'node-2': node('node-2') },
    edges: [],
    goals: [],
    knowledge: {},
  } as unknown as LearnStore
}

function RoundtripProbe({
  path,
  fileNodeId,
  initialStore,
}: {
  path: string
  fileNodeId: string
  initialStore: LearnStore
}) {
  const [store, setStore] = useState<LearnStore>(() => initialStore)
  const nodeAnnotations = annotationsOfNode(store, fileNodeId)
  const result = useLocalDocAnnotations({
    path,
    fileNodeId,
    nodeAnnotations,
    onUpdateNode: (patch) => {
      roundtripWrites.value += 1
      setStore((prev) => replaceNodeAnnotations(prev, fileNodeId, patch.annotations ?? []))
    },
  })
  actionsRef = result
  currentAnnotations = result.annotations
  roundtripRef = { store, annotations: annotationsOfNode(store, fileNodeId), setStore }
  return React.createElement('div', null, String(result.annotations.length))
}

function mountRoundtripProbe(props: Parameters<typeof RoundtripProbe>[0], strict = false) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const probe = React.createElement(RoundtripProbe, props)
  act(() => {
    root.render(strict ? React.createElement(React.StrictMode, null, probe) : probe)
  })
  return { container, root }
}

function mountProbe(props: Parameters<typeof Probe>[0]) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  act(() => {
    root.render(React.createElement(Probe, props))
  })
  return { container, root }
}

describe('useLocalDocAnnotations', () => {
  it('localStorage 读写按路径分键', () => {
    saveLocalDocAnnotations(PATH, [baseAnnotation])
    expect(loadLocalDocAnnotations(PATH)).toEqual([baseAnnotation])
    expect(loadLocalDocAnnotations('E:/docs/other.md')).toEqual([])
    saveLocalDocAnnotations(PATH, [])
    expect(localStorage.getItem('moji:localDocAnnotations:v1:' + PATH)).toBeNull()
  })

  it('未绑定：新建的标记写进 localStorage', async () => {
    const { root, container } = mountProbe({ path: PATH })
    expect(countRef.value).toBe(0)
    await act(async () => {
      saveRef?.('连续', '')
      await Promise.resolve()
    })
    const stored = loadLocalDocAnnotations(PATH)
    expect(stored).toHaveLength(1)
    expect(stored[0]!.term).toBe('连续')
    expect(stored[0]!.kind).toBe('note')
    expect(stored[0]!.body).toBe('')
    act(() => root.unmount())
    container.remove()
  })

  it('已绑定：改动写回节点，不碰 localStorage', async () => {
    const onUpdateNode = vi.fn()
    const { root, container } = mountProbe({
      path: PATH,
      fileNodeId: 'node-1',
      nodeAnnotations: [],
      onUpdateNode,
    })
    await act(async () => {
      saveRef?.('极限', '趋近')
      await Promise.resolve()
    })
    expect(onUpdateNode).toHaveBeenCalled()
    const patch = onUpdateNode.mock.calls.at(-1)![0] as { annotations: Annotation[] }
    expect(patch.annotations).toHaveLength(1)
    expect(patch.annotations[0]!.term).toBe('极限')
    expect(localStorage.getItem('moji:localDocAnnotations:v1:' + PATH)).toBeNull()
    act(() => root.unmount())
    container.remove()
  })

  it('从未绑定变成已绑定：本地那份搬上节点，不清空用户的标记', async () => {
    saveLocalDocAnnotations(PATH, [baseAnnotation])
    const onUpdateNode = vi.fn()
    const { container, root } = mountProbe({ path: PATH })
    // Rebind: the same component is switched to carry a node identity
    act(() => {
      root.render(
        React.createElement(Probe, {
          path: PATH,
          fileNodeId: 'node-2',
          nodeAnnotations: [],
          onUpdateNode,
        }),
      )
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(countRef.value).toBe(1)
    const patch = onUpdateNode.mock.calls.at(-1)![0] as { annotations: Annotation[] }
    expect(patch.annotations.map((a) => a.term)).toEqual(['连续'])
    expect(loadLocalDocAnnotations(PATH)).toEqual([])
    act(() => root.unmount())
    container.remove()
  })

  it('新建的 doc 标记经过节点账本往返后保留样式与锚点', async () => {
    const { root, container } = mountRoundtripProbe({
      path: PATH,
      fileNodeId: 'node-1',
      initialStore: makeRoundtripStore(),
    })
    const style = { italic: true, bg: 'amber', underline: true, fg: 'violet' }
    const anchor = { type: 'doc' as const, start: 4, end: 6, quote: '连续', prefix: '函数的' }

    await act(async () => {
      actionsRef!.saveAnnotation('连续', '', style, 0, anchor)
      await Promise.resolve()
    })

    const saved = annotationsOfNode(roundtripRef!.store, 'node-1')
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({ term: '连续', body: '', kind: 'note', anchor, style })
    expect(Object.keys(saved[0]!.style!)).toEqual(Object.keys(style))
    expect(roundtripWrites.value).toBeGreaterThan(0)
    expect(loadLocalDocAnnotations(PATH)).toEqual([])
    act(() => root.unmount())
    container.remove()
  })

  it('了解注解经过账本规范化后仍保持默认 understand 语义', async () => {
    const { root, container } = mountRoundtripProbe({
      path: PATH,
      fileNodeId: 'node-1',
      initialStore: makeRoundtripStore(),
    })
    const anchor = { type: 'doc' as const, start: 0, end: 2, quote: '连续' }

    await act(async () => {
      actionsRef!.upsertUnderstand('连续', anchor, '定义文本')
      await Promise.resolve()
    })

    const saved = annotationsOfNode(roundtripRef!.store, 'node-1')
    expect(saved).toHaveLength(1)
    expect(saved[0]!.kind ?? 'understand').toBe('understand')
    expect(saved[0]).toMatchObject({ term: '连续', body: '定义文本', anchor, thread: [] })
    act(() => root.unmount())
    container.remove()
  })

  it('外部修改与删除只同步进 hook，不回写节点', async () => {
    const initial = replaceNodeAnnotations(makeRoundtripStore(), 'node-1', [baseAnnotation])
    const { root, container } = mountRoundtripProbe({ path: PATH, fileNodeId: 'node-1', initialStore: initial })

    const edited = { ...baseAnnotation, body: '外部修改' }
    await act(async () => {
      roundtripRef!.setStore((prev) => replaceNodeAnnotations(prev, 'node-1', [edited]))
      await Promise.resolve()
    })
    const writesAfterEdit = roundtripWrites.value
    expect(currentAnnotations).toHaveLength(1)
    expect(currentAnnotations[0]!.body).toBe('外部修改')

    await act(async () => {
      roundtripRef!.setStore((prev) => replaceNodeAnnotations(prev, 'node-1', []))
      await Promise.resolve()
    })
    expect(currentAnnotations).toEqual([])
    expect(roundtripWrites.value).toBe(writesAfterEdit)
    act(() => root.unmount())
    container.remove()
  })

  it('切换绑定文件节点时不把旧节点标记写进新节点', async () => {
    const initial = replaceNodeAnnotations(makeRoundtripStore(), 'node-1', [baseAnnotation])
    const { root, container } = mountRoundtripProbe({ path: PATH, fileNodeId: 'node-1', initialStore: initial })

    await act(async () => {
      root.render(
        React.createElement(RoundtripProbe, {
          path: OTHER_PATH,
          fileNodeId: 'node-2',
          initialStore: initial,
        }),
      )
      await Promise.resolve()
    })

    expect(currentAnnotations).toEqual([])
    expect(annotationsOfNode(roundtripRef!.store, 'node-1')).toHaveLength(1)
    expect(annotationsOfNode(roundtripRef!.store, 'node-2')).toEqual([])
    act(() => root.unmount())
    container.remove()
  })

  it('StrictMode 初次挂载时本地标记合并到绑定节点', async () => {
    saveLocalDocAnnotations(PATH, [baseAnnotation])
    const { root, container } = mountRoundtripProbe(
      { path: PATH, fileNodeId: 'node-1', initialStore: makeRoundtripStore() },
      true,
    )
    await act(async () => {
      await Promise.resolve()
    })

    expect(annotationsOfNode(roundtripRef!.store, 'node-1')).toHaveLength(1)
    expect(annotationsOfNode(roundtripRef!.store, 'node-1')[0]!.term).toBe('连续')
    expect(currentAnnotations.map((a) => a.term)).toEqual(['连续'])
    act(() => root.unmount())
    container.remove()
  })

  it('未绑定页签换路径时不把旧路径的标记写入新路径', async () => {
    const first = { ...baseAnnotation, body: '旧路径' }
    const second = { ...baseAnnotation, id: 'a2', body: '新路径' }
    saveLocalDocAnnotations(PATH, [first])
    saveLocalDocAnnotations(OTHER_PATH, [second])
    const { root, container } = mountProbe({ path: PATH })

    await act(async () => {
      root.render(React.createElement(Probe, { path: OTHER_PATH }))
      await Promise.resolve()
    })

    expect(currentAnnotations.map((a) => a.body)).toEqual(['新路径'])
    expect(loadLocalDocAnnotations(PATH)).toEqual([first])
    expect(loadLocalDocAnnotations(OTHER_PATH)).toEqual([second])
    act(() => root.unmount())
    container.remove()
  })
})

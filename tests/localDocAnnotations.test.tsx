// @vitest-environment happy-dom
/**
 * 本地文本文件的注解层：未绑定写 localStorage，绑定写文件节点，绑定那一刻把本地那份搬上节点。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Annotation } from '../src/learn/types'
import {
  loadLocalDocAnnotations,
  saveLocalDocAnnotations,
  useLocalDocAnnotations,
} from '../src/components/learn/localDocAnnotations'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const PATH = 'E:/docs/test.md'

const baseAnnotation: Annotation = {
  id: 'a1',
  term: '连续',
  body: '函数的连续性',
  kind: 'note',
  anchor: { type: 'doc', start: 0, end: 2, quote: '连续' },
}

beforeEach(() => {
  localStorage.clear()
})

/** 控件：把 hook 的 saveAnnotation 暴露到外部调用 */
let saveRef: ((term: string, body: string) => void) | null = null
let countRef = { value: 0 }

function Probe(props: {
  path: string
  fileNodeId?: string
  nodeAnnotations?: Annotation[]
  onUpdateNode?: (patch: { annotations?: Annotation[] }) => void
}) {
  const { annotations, saveAnnotation } = useLocalDocAnnotations(props)
  saveRef = (term, body) => saveAnnotation(term, body)
  countRef.value = annotations.length
  return React.createElement('div', null, String(annotations.length))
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
    // 换绑：同一个组件改成带节点身份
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
})

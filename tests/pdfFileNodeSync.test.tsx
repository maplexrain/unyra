/** @vitest-environment happy-dom */
/**
 * Regression: deleting annotations from the 释义库 while a bound PDF tab is open must not
 * resurrect them. `usePdfFileNode` used to keep every local annotation missing from the
 * incoming node snapshot ("write-back in flight"), conflating a just-added local mark with an
 * external deletion; it then wrote the merged old list back to the node.
 */
import React, { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Annotation } from '../src/learn/types'
import { usePdfFileNode } from '../src/components/learn/pdf/usePdfFileNode'
import { annotationsToNode, type PdfAnnotation } from '../src/components/learn/pdf/pdfAnnotations'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const pdfAnno = (id: string): PdfAnnotation => ({
  id,
  pageNum: 1,
  kind: 'note',
  text: `选段-${id}`,
  note: `释义-${id}`,
  rects: [{ left: 1, top: 2, width: 3, height: 4 }],
  createdAt: 1,
})

const nodeAnnos = (ids: string[]): Annotation[] => annotationsToNode(ids.map(pdfAnno))

let latest: ReturnType<typeof usePdfFileNode> | null = null
let setExternal: React.Dispatch<React.SetStateAction<Annotation[]>> | null = null
const writes: Annotation[][] = []

function Harness({ initial, roundtrip }: { initial: Annotation[]; roundtrip: boolean }) {
  const [node, setNode] = useState<Annotation[]>(() => initial)
  setExternal = setNode
  const result = usePdfFileNode({
    path: 'C:/docs/sync-test.pdf',
    fileNodeId: 'file-1',
    nodeAnnotations: node,
    onUpdateNode: (patch) => {
      if (!patch.annotations) return
      writes.push(patch.annotations)
      if (roundtrip) setNode(patch.annotations)
    },
    title: 'sync-test.pdf',
  })
  latest = result
  return null
}

function mount(initial: Annotation[], roundtrip: boolean) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  act(() => {
    root.render(React.createElement(Harness, { initial, roundtrip }))
  })
  return { container, root }
}

beforeEach(() => {
  localStorage.clear()
  latest = null
  setExternal = null
  writes.length = 0
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('usePdfFileNode 与释义库删除同步', () => {
  it('外部删除节点上的释义后，本地同步删除且不会写回旧条目', () => {
    const { container, root } = mount(nodeAnnos(['a', 'b', 'c']), false)
    expect(latest!.annotations.map((a) => a.id)).toEqual(['a', 'b', 'c'])

    act(() => setExternal!(nodeAnnos(['b', 'c'])))
    expect(latest!.annotations.map((a) => a.id)).toEqual(['b', 'c'])
    expect(writes).toEqual([])
    act(() => root.unmount())
    container.remove()
  })

  it('本地新增后节点回写，再从释义库删除该条也不会复活', () => {
    const { container, root } = mount(nodeAnnos(['a', 'b']), true)
    act(() => latest!.setAnnotations((prev) => [...prev, pdfAnno('d')]))
    expect(latest!.annotations.map((a) => a.id)).toEqual(['a', 'b', 'd'])
    expect(writes.at(-1)?.map((a) => a.id)).toEqual(['a', 'b', 'd'])
    const writesAfterAdd = writes.length

    act(() => setExternal!((prev) => prev.filter((a) => a.id !== 'd')))
    expect(latest!.annotations.map((a) => a.id)).toEqual(['a', 'b'])
    // No stale write-back after the external deletion (would re-add `d` on the node roundtrip).
    expect(writes).toHaveLength(writesAfterAdd)
    act(() => root.unmount())
    container.remove()
  })
})
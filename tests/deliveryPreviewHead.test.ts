/**
 * In-bubble preview head bar (DeliveryPreview).
 *
 * The head bar is the only place where a delivery preview can be moved, revealed on disk or started
 * as an exam, so these are the contracts pinned here:
 * 1. an exam paper gets a start button that goes through the shared exam-start channel (lib/examStart)
 *    instead of opening a tab; a paper with no questions disables it;
 * 2. anything with a file gets the reveal button — a local file reveals itself, a superdoc / classroom
 *    reveals its artifact, an inline exam / note reveals the node record that stores it — and only a
 *    teaching document (read in-app) and a web source (no file) go without one;
 * 3. centering is a button, not a side effect: opening a preview must not scroll the message list.
 */
// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { LearnStore } from '../src/learn/types'
import type { NodeRecord } from '../src/learn/v4/types'
import { emptyLearnStore } from '../src/learn/store/empty'
import { setLiveLearnStore } from '../src/learn/store/live'
import { refreshStorageRoot, setUserScope } from '../src/lib/storage'
import { registerExamStarter } from '../src/lib/examStart'
import { DeliveryBlock } from '../src/components/agent/panel/DeliveryBlock'
import type { DeliveryRecord } from '../src/agent/delivery'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const questions = [
  {
    id: 'q1',
    type: 'single' as const,
    stem: '极限的定义是？',
    options: [
      { id: 'a', text: 'ε-δ' },
      { id: 'b', text: '随便' },
    ],
    answer: ['a'],
    points: 10,
  },
]

function examNode(id: string, title: string, withQuestions = true): NodeRecord<'exam'> {
  return {
    id,
    goalId: 'gA',
    kind: 'exam',
    title,
    createdAt: 0,
    updatedAt: 0,
    data: {
      examKind: 'quiz',
      level: 'easy',
      minutes: 0,
      questions: withQuestions ? questions : [],
      attempts: [],
    },
  } as NodeRecord<'exam'>
}

function storeWith(exams: NodeRecord<'exam'>[]): LearnStore {
  const root: NodeRecord<'doc'> = {
    id: 'rootA',
    title: '高等数学',
    goalId: 'gA',
    kind: 'doc',
    createdAt: 0,
    updatedAt: 0,
    data: { teaching: '', description: '', status: 'learning', annotationIds: [], origin: 'user' },
  }
  const nodes: Record<string, NodeRecord> = { rootA: root }
  for (const e of exams) nodes[e.id] = e
  return {
    ...emptyLearnStore(),
    nodes,
    edges: exams.map((e) => ({ from: 'rootA', to: e.id, createdAt: 0 })),
    goals: [{ id: 'gA', title: '高等数学', rootNodeId: 'rootA', question: '高等数学', createdAt: 0, updatedAt: 0 }],
    activeGoalId: 'gA',
  } as LearnStore
}

const win = window as unknown as { mojiNative?: unknown }
const initialNative = win.mojiNative
const reveal = vi.fn(async () => ({ ok: true as const }))
const revealInRoot = vi.fn(async () => ({ ok: true as const }))

async function mockNative() {
  win.mojiNative = {
    storage: {
      info: async () => ({ root: 'C:/data' }),
      reveal: revealInRoot,
    },
    files: {
      stat: vi.fn(async (p: string) => ({
        ok: true,
        exists: true,
        stat: { exists: true, isDirectory: false, isFile: true, size: 12, mtimeMs: 0, ctimeMs: 0, path: p },
      })),
    },
    local: { reveal },
  }
  setUserScope('u1')
  await refreshStorageRoot()
}

afterEach(() => {
  setLiveLearnStore(null)
  registerExamStarter(null)
  setUserScope(null)
  win.mojiNative = initialNative
  reveal.mockClear()
  revealInRoot.mockClear()
})

async function openFirstRow(delivery: DeliveryRecord, host?: HTMLElement) {
  const div = host ?? document.createElement('div')
  const root = createRoot(div)
  await act(async () => {
    root.render(React.createElement(DeliveryBlock, { delivery, goalId: 'gA' }))
  })
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
  const row = div.querySelector<HTMLButtonElement>('[data-delivery-key]')
  expect(row).toBeTruthy()
  await act(async () => {
    row!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  return { div, root }
}

describe('消息内预览顶部栏 (DeliveryPreview head bar)', () => {
  it('试卷预览显示开始考试，点击走统一的考试启动通道', async () => {
    await mockNative()
    setLiveLearnStore(storeWith([examNode('e1', '极限小考')]))
    const starter = vi.fn(() => 'started' as const)
    registerExamStarter(starter)

    const { div, root } = await openFirstRow({
      files: [{ path: '@docs/e1', action: 'created' }],
      sources: [],
    })
    const start = div.querySelector<HTMLButtonElement>('[data-delivery-start-exam="1"]')
    expect(start).toBeTruthy()
    expect(start!.disabled).toBe(false)
    await act(async () => {
      start!.click()
    })
    expect(starter).toHaveBeenCalledWith('e1')
    // An inline paper has no artifact file, so the reveal button points at the node record that
    // stores its questions instead of disappearing.
    const revealButton = div.querySelector<HTMLButtonElement>('[data-delivery-reveal="1"]')
    expect(revealButton).toBeTruthy()
    await act(async () => {
      revealButton!.click()
      await Promise.resolve()
    })
    expect(revealInRoot).toHaveBeenCalledWith('users/u1/goals/gA/nodes/e1.json')

    await act(async () => {
      root.unmount()
    })
  })

  it('没有题目的试卷禁用开始考试', async () => {
    await mockNative()
    setLiveLearnStore(storeWith([examNode('e2', '空卷', false)]))
    const starter = vi.fn(() => 'started' as const)
    registerExamStarter(starter)

    const { div, root } = await openFirstRow({
      files: [{ path: '@docs/e2', action: 'created' }],
      sources: [],
    })
    const start = div.querySelector<HTMLButtonElement>('[data-delivery-start-exam="1"]')
    expect(start!.disabled).toBe(true)
    await act(async () => {
      start!.click()
    })
    expect(starter).not.toHaveBeenCalled()

    await act(async () => {
      root.unmount()
    })
  })

  it('本地文件预览可在资源管理器中定位，用的是解析后的真实路径', async () => {
    await mockNative()
    setLiveLearnStore(storeWith([]))
    const { div, root } = await openFirstRow({
      files: [{ path: '@files/goals-report.html', action: 'created' }],
      sources: [],
    })
    const button = div.querySelector<HTMLButtonElement>('[data-delivery-reveal="1"]')
    expect(button).toBeTruthy()
    await act(async () => {
      button!.click()
      await Promise.resolve()
    })
    expect(reveal).toHaveBeenCalledWith('C:/data/users/u1/goals/gA/files/goals-report.html')

    await act(async () => {
      root.unmount()
    })
  })

  it('超级文档等文件型节点定位到产物文件本身，而不是节点记录', async () => {
    await mockNative()
    const superdoc: NodeRecord<'file'> = {
      id: 'sd1',
      goalId: 'gA',
      kind: 'file',
      title: '极限讲义',
      createdAt: 0,
      updatedAt: 0,
      data: { fileKind: 'local', url: '@files/极限讲义.sdoc.html', viewer: 'superdoc' },
    } as NodeRecord<'file'>
    const base = storeWith([])
    setLiveLearnStore({ ...base, nodes: { ...base.nodes, sd1: superdoc } })

    const { div, root } = await openFirstRow({
      files: [{ path: '@docs/sd1', action: 'created' }],
      sources: [],
    })
    expect(div.querySelector('[data-delivery-preview]')?.getAttribute('data-delivery-preview')).toBe('super')
    const button = div.querySelector<HTMLButtonElement>('[data-delivery-reveal="1"]')
    expect(button).toBeTruthy()
    await act(async () => {
      button!.click()
      await Promise.resolve()
    })
    expect(reveal).toHaveBeenCalledWith('C:/data/users/u1/goals/gA/files/极限讲义.sdoc.html')

    await act(async () => {
      root.unmount()
    })
  })

  it('教学文档没有文件定位按钮（在应用内阅读），网页来源也没有', async () => {
    await mockNative()
    setLiveLearnStore(storeWith([]))
    const { div, root } = await openFirstRow({
      files: [{ path: '@docs/rootA', action: 'created' }],
      sources: [],
    })
    expect(div.querySelector('[data-delivery-preview]')?.getAttribute('data-delivery-preview')).toBe('teach')
    expect(div.querySelector('[data-delivery-reveal="1"]')).toBeNull()

    await act(async () => {
      root.unmount()
    })
  })

  it('单击标题栏把预览滚到消息列表垂直中线；展开本身不滚动', async () => {
    await mockNative()
    setLiveLearnStore(storeWith([]))
    const scrollTo = vi.fn()
    const scroller = document.createElement('div')
    scroller.setAttribute('data-message-scroll', '')
    scroller.scrollTo = scrollTo as unknown as typeof scroller.scrollTo
    scroller.getBoundingClientRect = () =>
      ({ top: 0, height: 600, bottom: 600, left: 0, right: 800, width: 800 }) as DOMRect

    const { div, root } = await openFirstRow(
      { files: [{ path: 'C:/tmp/note.txt', action: 'created' }], sources: [] },
      scroller,
    )
    const preview = div.querySelector<HTMLElement>('[data-delivery-preview]')!
    preview.getBoundingClientRect = () =>
      ({ top: 300, height: 400, bottom: 700, left: 0, right: 800, width: 800 }) as DOMRect

    // Opening a preview is not a scroll: the reader keeps their place.
    expect(scrollTo).not.toHaveBeenCalled()
    expect(scroller.scrollTop).toBe(0)

    await act(async () => {
      div.querySelector<HTMLElement>('[data-delivery-preview-head="1"]')!.click()
    })
    expect(scrollTo).toHaveBeenCalledWith({ top: 200, behavior: 'smooth' })

    await act(async () => {
      root.unmount()
    })
  })
})
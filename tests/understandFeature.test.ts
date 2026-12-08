// @vitest-environment happy-dom
/**
 * 「了解」多轮追问的守门测试：计数口径、页签上下文提示词、注解 thread 持久化、
 * 以及文档浮层上的追问入口（SVG 按钮 + 条数 + 点击回调）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { countFollowUps } from '../shared/understandFollowUp'
import { buildUnderstandSystemPrompt } from '../src/learn/ai/understand'
import { docKind } from '../src/learn/v4/kinds/doc'
import { webKindSpec } from '../src/learn/v4/kinds/web'
import {
  addAnnotation,
  updateAnnotation,
} from '../src/learn/v4/viewSessions'
import {
  hideAnnotationPopup,
  setAnnotationActions,
  showAnnotationPopup,
} from '../src/lib/annotation'
import { docNode, makeV4Store } from './v4/storeFixture'

const threads = [
  { role: 'user' as const, content: '为什么是这个结论？', at: 1 },
  { role: 'assistant' as const, content: '因为前提里给了边界条件。', at: 2 },
  { role: 'user' as const, content: '能举个反例吗？', at: 3 },
]

afterEach(() => {
  hideAnnotationPopup()
  setAnnotationActions(undefined)
  document.body.innerHTML = ''
})

describe('了解追问：数据与提示词', () => {
  it('计数只数用户追问，AI 回答不单独计数', () => {
    expect(countFollowUps(undefined)).toBe(0)
    expect(countFollowUps([])).toBe(0)
    expect(countFollowUps(threads)).toBe(2)
    const assistantOnly = [{ role: 'assistant' as const, content: '先给结论', at: 1 }]
    expect(countFollowUps(assistantOnly)).toBe(0)
  })

  it('系统提示词注入当前页签的类型、标题、位置与前后文', () => {
    const prompt = buildUnderstandSystemPrompt({
      term: '光速不变',
      tab: {
        kind: 'doc',
        title: '狭义相对论',
        detail: '第二章 · 光速',
        surroundings: '…在前面的推导里，我们假设了光速不随参考系变化…',
      },
    })
    expect(prompt).toContain('狭义相对论')
    expect(prompt).toContain('文档页签')
    expect(prompt).toContain('第二章 · 光速')
    expect(prompt).toContain('光速不随参考系变化')
    expect(prompt).toContain('read_selection')
    expect(prompt).toContain('write_explanation')
    // 追问不再被当成一次性词典请求
    expect(prompt).toContain('追问')
  })

  it('节点落盘校验保留 thread（文档 / 网页两条持久化路径）', () => {
    const doc = docKind.createData({
      teaching: '正文',
      annotations: [{ term: '一个词', body: '释义', kind: 'understand', thread: threads }],
    })
    expect(doc.ok).toBe(true)
    if (!doc.ok) return
    expect(doc.data!.annotations[0]?.thread).toEqual(threads)

    const web = webKindSpec.createData({
      url: 'https://example.com/a',
      annotations: [{ term: '一个词', body: '释义', kind: 'understand', thread: threads }],
    })
    expect(web.ok).toBe(true)
    if (!web.ok) return
    expect(web.data!.annotations?.[0]?.thread).toEqual(threads)
  })

  it('注解 thread 能写进 store，重新了解可通过空数组清空', () => {
    const initial = makeV4Store([docNode('n1', '测试节点', 'g1', '一个需要了解的词')], [])
    const added = addAnnotation(initial, 'n1', {
      term: '一个需要了解的词',
      body: '第一版释义',
      kind: 'understand',
      anchor: { type: 'term', term: '一个需要了解的词', occurrence: 0 },
      thread: threads,
    })
    const anno1 = (added.nodes.n1.data as { annotations: { id?: string; thread?: typeof threads }[] }).annotations[0]
    expect(anno1.thread).toHaveLength(3)
    expect(anno1.id).toBeTruthy()

    const edited = updateAnnotation(added, 'n1', anno1.id!, {
      body: '第二版释义',
      thread: [],
    })
    const anno2 = (edited.nodes.n1.data as { annotations: { body: string; thread?: typeof threads }[] }).annotations[0]
    expect(anno2.body).toBe('第二版释义')
    expect(anno2.thread).toHaveLength(0)
  })
})

describe('了解追问：文档浮层入口', () => {
  it('有追问记录时按钮后面备注条数，点击把词条与按钮位置交给上层', () => {
    const root = document.createElement('div')
    const span = document.createElement('span')
    span.className = 'moji-anno'
    span.dataset.anno = '这是一条释义'
    span.dataset.annoTerm = '一个词'
    span.dataset.annoKind = 'understand'
    span.dataset.annoId = 'anno-1'
    span.dataset.annoThread = '2'
    root.appendChild(span)
    document.body.appendChild(root)

    const onFollowUp = vi.fn()
    setAnnotationActions({ onFollowUp })
    showAnnotationPopup(span)

    const btn = document.querySelector<HTMLButtonElement>('.moji-anno-followup')
    expect(btn).not.toBeNull()
    expect(btn!.getAttribute('aria-label')).toContain('2 条追问')
    expect(btn!.querySelector('svg')).not.toBeNull()
    expect(btn!.textContent).toContain('2 条追问')

    btn!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(onFollowUp).toHaveBeenCalledTimes(1)
    expect(onFollowUp.mock.calls[0][0]).toBe('anno-1')
    expect(onFollowUp.mock.calls[0][1]).toBe('一个词')
    expect(onFollowUp.mock.calls[0][2]).toEqual({ x: expect.any(Number), y: expect.any(Number) })
  })

  it('没有追问记录时只显示图标，不显示「0 条追问」', () => {
    const root = document.createElement('div')
    const span = document.createElement('span')
    span.className = 'moji-anno'
    span.dataset.anno = '这是一条释义'
    span.dataset.annoTerm = '一个词'
    span.dataset.annoKind = 'understand'
    root.appendChild(span)
    document.body.appendChild(root)

    setAnnotationActions({ onFollowUp: vi.fn() })
    showAnnotationPopup(span)
    const btn = document.querySelector<HTMLButtonElement>('.moji-anno-followup')
    expect(btn).not.toBeNull()
    expect(btn!.textContent?.trim()).toBe('')
    expect(btn!.querySelector('svg')).not.toBeNull()
  })
})

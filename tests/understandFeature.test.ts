// @vitest-environment happy-dom
/**
 * Gate tests for "understand" follow-up turns: counting rule, tab-context prompt, annotation
 * thread persistence, and the follow-up entry on the document overlay (SVG button + count +
 * click callback).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { countFollowUps } from '../shared/understandFollowUp'
import { buildUnderstandSystemPrompt } from '../src/learn/ai/understand'
import { docKind } from '../src/learn/v4/kinds/doc'
import { webKindSpec } from '../src/learn/v4/kinds/web'
import {
  addAnnotation,
  updateAnnotation,
} from '../src/learn/v4/viewSessions'
import { annotationsOfNode } from '../src/learn/knowledgeAnnotations'
import { GlossPanel } from '../src/components/learn/note/GlossPanel'
import { createGloss } from '../src/learn/annotationModel'
import { docNode, makeV4Store } from './v4/storeFixture'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const threads = [
  { role: 'user' as const, content: '为什么是这个结论？', at: 1 },
  { role: 'assistant' as const, content: '因为前提里给了边界条件。', at: 2 },
  { role: 'user' as const, content: '能举个反例吗？', at: 3 },
]

afterEach(() => {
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
    expect(prompt).toContain('Document tab')
    expect(prompt).toContain('第二章 · 光速')
    expect(prompt).toContain('光速不随参考系变化')
    expect(prompt).toContain('read_selection')
    expect(prompt).toContain('write_explanation')
    // Follow-ups are no longer treated as one-off dictionary requests
    expect(prompt).toContain('follow-ups')
  })

  it('注解 thread 随知识库持久化（节点只留索引）', () => {
    const doc = docKind.createData({ teaching: '正文', annotationIds: ['a1'] })
    expect(doc.ok).toBe(true)
    if (!doc.ok) return
    expect(doc.data).not.toHaveProperty('annotations')
    expect(doc.data!.annotationIds).toEqual(['a1'])

    const web = webKindSpec.createData({ url: 'https://example.com/a', annotationIds: ['a1'] })
    expect(web.ok).toBe(true)
    if (!web.ok) return
    expect(web.data).not.toHaveProperty('annotations')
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
    const anno1 = annotationsOfNode(added, 'n1')[0]
    expect(anno1.thread).toHaveLength(3)
    expect(anno1.id).toBeTruthy()

    const edited = updateAnnotation(added, 'n1', anno1.id!, {
      body: '第二版释义',
      thread: [],
    })
    const anno2 = annotationsOfNode(edited, 'n1')[0]
    expect(anno2.body).toBe('第二版释义')
    expect(anno2.thread).toHaveLength(0)
  })
})

describe('统一标记浮层：所有页签共用 GlossPanel', () => {
  function renderTip(props: Partial<React.ComponentProps<typeof GlossPanel>> & { term: string }) {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const defaults: React.ComponentProps<typeof GlossPanel> = {
      term: props.term,
      glosses: [],
      global: false,
      mode: 'browse',
      onSaveGloss: () => {},
      onDeleteGloss: () => {},
      onSetPrimary: () => {},
      onToggleGlobal: () => {},
      onUnmark: () => {},
      onFollowUp: () => {},
      onClose: () => {},
    }
    act(() => root.render(React.createElement(GlossPanel, { ...defaults, ...props })))
    return {
      container,
      cleanup: () => {
        act(() => root.unmount())
        container.remove()
      },
    }
  }

  it('有释义时展示当前释义，并可追问', () => {
    const gloss = createGloss({ body: '这是一条释义', kind: 'word', source: 'manual' })
    const onFollowUp = vi.fn()
    const view = renderTip({ term: '一个词', glosses: [gloss], primaryGlossId: gloss.id, onFollowUp })
    const pop = view.container.querySelector<HTMLElement>('.moji-tip-panel')!
    expect(pop.getAttribute('data-level')).toBe('1')
    expect(pop.querySelector('.moji-tip-content')!.textContent).toContain('这是一条释义')
    const ask = Array.from(pop.querySelectorAll<HTMLButtonElement>('.moji-tip-more')).find((b) =>
      b.textContent?.includes('追问'),
    )!
    expect(ask).toBeTruthy()
    act(() => ask.click())
    expect(onFollowUp).toHaveBeenCalledWith(gloss, undefined)
    view.cleanup()
  })

  it('没有释义时进入管理页：保存第一条手动释义跳到一级页，回到管理页可取消标记', () => {
    const onSaveGloss = vi.fn()
    const onUnmark = vi.fn()
    const view = renderTip({ term: '一个词', onSaveGloss, onUnmark })
    const pop = view.container.querySelector<HTMLElement>('.moji-tip-panel')!
    expect(pop.getAttribute('data-level')).toBe('2')
    expect(pop.textContent).toContain('还没有释义')

    const manual = Array.from(pop.querySelectorAll<HTMLButtonElement>('.moji-tip-action')).find((b) =>
      b.textContent?.includes('手动释义'),
    )!
    act(() => manual.click())
    const draft = pop.querySelector<HTMLTextAreaElement>('.moji-tip-draft')!
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      setter.call(draft, '手写一条')
      draft.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const save = Array.from(pop.querySelectorAll<HTMLButtonElement>('.moji-tip-edit-btn')).find((b) =>
      b.textContent?.includes('保存'),
    )!
    act(() => save.click())
    expect(onSaveGloss).toHaveBeenCalledWith(expect.objectContaining({ body: '手写一条' }))
    // 第一条释义：保存后直接落到一级阅读页（不再停在管理页）
    expect(pop.getAttribute('data-level')).toBe('1')

    const manage = Array.from(pop.querySelectorAll<HTMLButtonElement>('.moji-tip-more')).find((b) =>
      b.textContent?.includes('添加释义'),
    )!
    act(() => manage.click())
    const unmark = pop.querySelector<HTMLButtonElement>('.moji-tip-unmark')!
    act(() => unmark.click())
    expect(onUnmark).toHaveBeenCalledTimes(1)
    view.cleanup()
  })

  it('管理页可切主释义 / 编辑 / 删除，级别 1 的全局开关能勾能取消', () => {
    const gloss = createGloss({ body: '旧释义', kind: 'word', source: 'manual' })
    const onSaveGloss = vi.fn()
    const onDeleteGloss = vi.fn()
    const onToggleGlobal = vi.fn()
    const view = renderTip({
      term: '一个词',
      glosses: [gloss],
      primaryGlossId: gloss.id,
      initialLevel: 2,
      onSaveGloss,
      onDeleteGloss,
      onToggleGlobal,
    })
    const pop = view.container.querySelector<HTMLElement>('.moji-tip-panel')!
    const rows = pop.querySelectorAll('.moji-tip-row')
    expect(rows).toHaveLength(1)
    expect(rows[0]!.querySelector('.moji-tip-text')!.textContent).toBe('旧释义')
    expect(rows[0]!.querySelectorAll('.moji-tip-btns button')).toHaveLength(3)

    const edit = rows[0]!.querySelector<HTMLButtonElement>('button[title="编辑"]')!
    act(() => edit.click())
    const draft = pop.querySelector<HTMLTextAreaElement>('.moji-tip-draft')!
    expect(draft.value).toBe('旧释义')
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      setter.call(draft, '改过的释义')
      draft.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const save = Array.from(pop.querySelectorAll<HTMLButtonElement>('.moji-tip-edit-btn')).find((b) =>
      b.textContent?.includes('保存'),
    )!
    act(() => save.click())
    expect(onSaveGloss).toHaveBeenCalledWith(expect.objectContaining({ id: gloss.id, body: '改过的释义' }))

    const del = pop.querySelector<HTMLButtonElement>('.moji-tip-row button[title="删除"]')!
    act(() => del.click())
    expect(onDeleteGloss).toHaveBeenCalledWith(gloss.id)

    const back = pop.querySelector<HTMLButtonElement>('.moji-tip-back')!
    act(() => back.click())
    const box = pop.querySelector<HTMLInputElement>('.moji-tip-head-check input')!
    expect(box.checked).toBe(false)
    act(() => box.click())
    expect(onToggleGlobal).toHaveBeenCalledWith(true)
    view.cleanup()
  })
})

// @vitest-environment happy-dom
/**
 * Gate tests for "understand" follow-up turns: counting rule, tab-context prompt, annotation
 * thread persistence, and the follow-up entry on the document overlay (SVG button + count +
 * click callback).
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
import { annotationsOfNode } from '../src/learn/knowledgeAnnotations'
import {
  hideAnnotationPopup,
  setAnnotationActions,
  showAnnotationPopup,
} from '../src/lib/annotation'
import { createAnnotation, createGloss, withGloss } from '../src/learn/annotationModel'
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
    // Follow-ups are no longer treated as one-off dictionary requests
    expect(prompt).toContain('追问')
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

describe('标记浮层：释义都在这一张卡里', () => {
  function spanFor(id: string, term: string): HTMLElement {
    const root = document.createElement('div')
    const span = document.createElement('span')
    span.className = 'moji-anno'
    span.dataset.annoTerm = term
    span.dataset.annoId = id
    span.textContent = term
    root.appendChild(span)
    document.body.appendChild(root)
    return span
  }

  it('一条释义一行：左侧正文，右侧四个图标按钮（设为主释义 / 追问 / 编辑 / 删除）', () => {
    const gloss = createGloss({ body: '这是一条释义', kind: 'word', source: 'manual' })
    const anno = withGloss(
      createAnnotation({ id: 'anno-1', term: '一个词', body: '', kind: 'note', anchor: { type: 'term', term: '一个词' } }),
      gloss,
    )
    const span = spanFor('anno-1', '一个词')
    const onFollowUp = vi.fn()
    setAnnotationActions({ lookup: () => anno, followUp: onFollowUp })
    showAnnotationPopup(span)

    const rows = document.querySelectorAll('.moji-tip-row')
    expect(rows).toHaveLength(1)
    expect(rows[0]!.querySelector('.moji-tip-text')!.textContent).toBe('这是一条释义')
    // The button already for the current gloss stays in place but is disabled, so the row width does not jump
    expect(rows[0]!.querySelectorAll('.moji-tip-btns button')).toHaveLength(4)
    expect(rows[0]!.querySelector('.moji-tip-btns button[data-gloss-act="primary"]')).toBeTruthy()

    const ask = rows[0]!.querySelector<HTMLButtonElement>('[data-gloss-act="ask"]')!
    ask.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(onFollowUp).toHaveBeenCalledWith('anno-1', gloss.id, expect.objectContaining({ x: expect.any(Number) }))
    hideAnnotationPopup()
  })

  it('没有释义时给输入框与「添加释义」，不再单开面板', () => {
    const anno = createAnnotation({
      id: 'anno-1',
      term: '一个词',
      body: '',
      kind: 'note',
      anchor: { type: 'term', term: '一个词' },
    })
    const span = spanFor('anno-1', '一个词')
    const onAdd = vi.fn()
    setAnnotationActions({ lookup: () => anno, addGloss: onAdd })
    showAnnotationPopup(span)

    expect(document.querySelector('.moji-anno-body')!.textContent).toContain('还没有释义')
    const input = document.querySelector<HTMLInputElement>('.moji-tip-input')!
    input.value = '手写一条'
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(onAdd).toHaveBeenCalledWith('anno-1', '手写一条')
    expect(document.querySelector<HTMLButtonElement>('[data-tip-act="add"]')!.textContent).toContain('添加释义')
    hideAnnotationPopup()
  })

  it('行内可编辑 / 删除，全局开关能勾也能取消', () => {
    const gloss = createGloss({ body: '旧释义', kind: 'word', source: 'manual' })
    const anno = withGloss(
      createAnnotation({ id: 'anno-1', term: '一个词', body: '', kind: 'note', anchor: { type: 'term', term: '一个词' } }),
      gloss,
    )
    const span = spanFor('anno-1', '一个词')
    const onUpdate = vi.fn()
    const onDelete = vi.fn()
    const onGlobal = vi.fn()
    setAnnotationActions({ lookup: () => anno, updateGloss: onUpdate, deleteGloss: onDelete, toggleGlobal: onGlobal })
    showAnnotationPopup(span)

    document.querySelector<HTMLButtonElement>('[data-gloss-act="edit"]')!.click()
    const edit = document.querySelector<HTMLTextAreaElement>('.moji-tip-edit')!
    expect(edit.value).toBe('旧释义')
    edit.value = '改过的释义'
    document.querySelector<HTMLButtonElement>('[data-gloss-act="save"]')!.click()
    expect(onUpdate).toHaveBeenCalledWith('anno-1', gloss.id, '改过的释义')

    document.querySelector<HTMLButtonElement>('[data-gloss-act="del"]')!.click()
    expect(onDelete).toHaveBeenCalledWith('anno-1', gloss.id)

    const box = document.querySelector<HTMLInputElement>('[data-tip-act="global"]')!
    expect(box.checked).toBe(false)
    box.checked = true
    box.dispatchEvent(new Event('change', { bubbles: true }))
    expect(onGlobal).toHaveBeenCalledWith('anno-1', true)
    hideAnnotationPopup()
  })
})

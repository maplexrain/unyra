/**
 * 注册表契约：11 种类型都能建、各自的专属校验都还在。
 */

import { describe, expect, it } from 'vitest'
import { ALL_NODE_KINDS, getKindSpec, kindLabel } from '../../src/learn/v4/registry'
import { createNode, updateNode } from '../../src/learn/v4/ops'
import type { NodeRecord } from '../../src/learn/v4/types'
import { SUPERDOC_MAX_CHARS } from '../../src/learn/v4/kinds/superdoc'
import { add, sliceWithGoal } from './helpers'

const SPEECH = { courseId: 'c1', title: '导数的几何意义', scenes: [{ id: 's1', title: '开场', html: '<div id="a"></div>', actions: [{ type: 'speak', text: '看这条切线' }] }] }

const valid: Record<string, unknown> = {
  doc: { teaching: '# 极限', description: '趋近' },
  outline: { intro: '先直觉', children: [{ title: '极限' }, { title: '连续' }] },
  note: { content: '自己的话', format: 'markdown' },
  superdoc: { html: '<button>点我</button>' },
  exam: { examKind: 'test', minutes: 10, questions: [{ type: 'choice', prompt: '1+1?', options: [{ key: 'A', text: '2' }, { key: 'B', text: '3' }], answer: 'A' }] },
  video: { input: 'https://example.com/v' },
  project: { path: 'src/chapter1' },
  file: { fileKind: 'web', url: 'https://example.com/doc' },
  web: { url: 'https://example.com/article' },
  classroom: { course: SPEECH },
  group: { memberIds: ['a', 'b'] },
}

describe('V4 注册表', () => {
  it('11 种类型齐全，label 都有', () => {
    expect(ALL_NODE_KINDS).toHaveLength(11)
    expect(ALL_NODE_KINDS).not.toContain('entry')
    for (const kind of ALL_NODE_KINDS) expect(kindLabel(kind)).toBeTruthy()
  })

  it('每种类型都能按自己的 createData 建出来', () => {
    for (const kind of ALL_NODE_KINDS) {
      const res = createNode(sliceWithGoal(), { kind, title: kind, goalId: 'g1', data: valid[kind] })
      expect(res.ok, `${kind} 应该能建`).toBe(true)
      if (!res.ok) continue
      expect(res.node.kind).toBe(kind)
      expect(res.node.id).not.toContain(':')
      expect(getKindSpec(kind).kind).toBe(kind)
    }
  })

  it('doc：正文有 LaTeX 损坏时拒写，并给出 moji:static / quote 诊断', () => {
    const start = add(sliceWithGoal(), 'doc', '极限', { teaching: '# 干净正文' })
    const damaged = updateNode(start.state, start.id, { data: { teaching: '正文里混进控制符\u0007' } })
    expect(damaged.ok).toBe(false)

    const withRefs = updateNode(start.state, start.id, {
      data: { teaching: '看 ![图](moji:static/abc123)\n\n```quote\n@a.md(0-1)\n```\n' },
    })
    expect(withRefs.ok).toBe(true)
    if (withRefs.ok) expect(withRefs.diagnostics?.join('/')).toContain('quote')
  })

  it('doc：understand 注解派生进目标知识库', () => {
    const start = add(sliceWithGoal(), 'doc', '极限', { teaching: '# x' })
    const res = updateNode(start.state, start.id, {
      data: { teaching: '# x', annotations: [{ term: 'ε-δ', body: '任意小', kind: 'understand' }] },
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.state.knowledge.g1.map((k) => k.term)).toEqual(['ε-δ'])
    expect(res.state.knowledge.g1[0].sourceNodeId).toBe(start.id)
  })

  it('outline：getSlots 返回 children，key 从标题生成且去重', () => {
    const res = createNode(sliceWithGoal(), {
      kind: 'outline',
      title: '第一章',
      goalId: 'g1',
      data: { children: [{ title: '极限' }, { title: '极限' }, { title: '连续' }] },
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    const node = res.state.nodes[res.node.id] as NodeRecord<'outline'>
    expect(getKindSpec('outline').getSlots?.(node).map((s) => s.key)).toEqual(['极限', '连续'])
    expect(node.data.children[0].key).toBe('极限')
  })

  it('note / superdoc / exam：上游最多一个', () => {
    for (const kind of ['note', 'superdoc', 'exam'] as const) expect(getKindSpec(kind).maxParents).toBe(1)
    expect(getKindSpec('note').allowedChildren).toEqual(['file', 'web'])
    expect(getKindSpec('superdoc').allowedChildren).toEqual(['note', 'file', 'web'])
    expect(getKindSpec('project').allowedChildren).toEqual([])
  })

  it('web：可以空白建卡（待绑定），给了地址就得是 http(s)，绑定后不可改', () => {
    // 空白卡 = 从顶部节点列表拖出来、还没写地址（卡面上有一条输入框）
    expect(createNode(sliceWithGoal(), { kind: 'web', title: 'x', goalId: 'g1', data: {} }).ok).toBe(true)
    expect(createNode(sliceWithGoal(), { kind: 'web', title: 'x', goalId: 'g1', data: { url: 'ftp://a' } }).ok).toBe(false)
    const ok = add(sliceWithGoal(), 'web', '这一页', { url: 'https://a.com/p' })
    expect(updateNode(ok.state, ok.id, { data: { url: 'https://a.com/q' } }).ok).toBe(false)
    // 页面自己长出来的字段照常可写
    expect(updateNode(ok.state, ok.id, { data: { shot: 'data:image/jpeg;base64,A', shotAt: 1 } }).ok).toBe(true)
    // 卡面呈现不带 url（url 只用于判断「待绑定」）
    const node = ok.state.nodes[ok.id] as NodeRecord<'web'>
    const presented = getKindSpec('web').canvas.present(node, {} as never)
    expect(presented.subtitle).toBe('')
    expect(presented.subtitle).not.toContain('a.com')
  })

  it('superdoc：空 html 与超上限都拒绝', () => {
    expect(createNode(sliceWithGoal(), { kind: 'superdoc', title: 'a', goalId: 'g1', data: { html: '   ' } }).ok).toBe(false)
    const huge = createNode(sliceWithGoal(), { kind: 'superdoc', title: 'b', goalId: 'g1', data: { html: 'x'.repeat(SUPERDOC_MAX_CHARS + 1) } })
    expect(huge.ok).toBe(false)
  })

  it('exam：更新卷面不覆写已有 attempts', () => {
    const start = add(sliceWithGoal(), 'exam', '第一章测验', valid.exam)
    if (!('state' in start)) throw new Error('unreachable')
    const before = start.state.nodes[start.id] as NodeRecord<'exam'>
    const withAttempt = {
      ...start.state,
      nodes: { ...start.state.nodes, [start.id]: { ...before, data: { ...before.data, attempts: [{ id: 'att1', startedAt: 1, answers: [] }] } } },
    } as typeof start.state
    const res = updateNode(withAttempt, start.id, { data: { attempts: [{ id: 'att2' }, { id: 'att3' }], minutes: 10 } })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    const after = res.node as NodeRecord<'exam'>
    expect(after.data.attempts.map((a) => a.id)).toEqual(['att1'])
    expect(res.diagnostics?.join('/')).toContain('attempts')
  })

  it('exam：空白壳可建，显式空 questions[] 仍拒', () => {
    const blank = createNode(sliceWithGoal(), { kind: 'exam', title: '空卷', goalId: 'g1', data: {} })
    expect(blank.ok).toBe(true)
    expect(createNode(sliceWithGoal(), { kind: 'exam', title: '坏卷', goalId: 'g1', data: { questions: [] } }).ok).toBe(false)
  })

  it('video：confirmed 之后 input 冻结', () => {
    const start = add(sliceWithGoal(), 'video', '视频', { input: 'a.mp4', confirmed: true })
    expect(updateNode(start.state, start.id, { data: { input: 'b.mp4' } }).ok).toBe(false)
    expect(updateNode(start.state, start.id, { title: '改标题' }).ok).toBe(true)
  })

  it('project：空白壳可建，显式空 path 拒，pathKind 自动推断', () => {
    expect(createNode(sliceWithGoal(), { kind: 'project', title: '空', goalId: 'g1', data: {} }).ok).toBe(true)
    expect(createNode(sliceWithGoal(), { kind: 'project', title: '空', goalId: 'g1', data: { path: '' } }).ok).toBe(false)
    const rel = add(sliceWithGoal(), 'project', '相对', { path: 'src/a' })
    const abs = add(sliceWithGoal(), 'project', '绝对', { path: 'E:/work/a' })
    expect((rel.state.nodes[rel.id] as NodeRecord<'project'>).data.pathKind).toBe('relative')
    expect((abs.state.nodes[abs.id] as NodeRecord<'project'>).data.pathKind).toBe('absolute')
  })

  it('file：web 必须 http(s)，toAgentView 不吐 whitelist/blacklist', () => {
    expect(createNode(sliceWithGoal(), { kind: 'file', title: 'x', goalId: 'g1', data: { fileKind: 'web', url: 'ftp://a' } }).ok).toBe(false)
    const ok = add(sliceWithGoal(), 'file', '网页', { fileKind: 'web', url: 'https://a.com', whitelist: ['.main'], blacklist: ['.ads'] })
    const view = getKindSpec('file').toAgentView?.(ok.state.nodes[ok.id] as NodeRecord<'file'>, ok.state) ?? {}
    expect(Object.keys(view)).not.toContain('whitelist')
    expect(Object.keys(view)).not.toContain('blacklist')
  })

  it('classroom：auditCourse 的 errors 拒存、warnings 回诊断', () => {
    expect(createNode(sliceWithGoal(), { kind: 'classroom', title: '空课件', goalId: 'g1', data: { course: { courseId: 'c', title: 't', scenes: [] } } }).ok).toBe(false)
    const ok = createNode(sliceWithGoal(), { kind: 'classroom', title: '课堂', goalId: 'g1', data: { course: SPEECH } })
    expect(ok.ok).toBe(true)
    if (!ok.ok) return
    const noisy = { ...SPEECH, scenes: [{ ...SPEECH.scenes[0], actions: [{ type: 'speak', text: '这是一句非常非常长的讲解词超过了二十个字的上限' }] }] }
    const res = updateNode(ok.state, ok.node.id, { data: { course: noisy } })
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.diagnostics?.length).toBeGreaterThan(0)
  })
})

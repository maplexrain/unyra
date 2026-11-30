/**
 * 引用 chip 的生成与校验（见 src/learn/ops/chip）。
 *
 * 钉的是这条保证的两面：**build 生成的 chip 一定定位得到**（payload 永远带 nodeId、
 * 生成前先对 store 解析，定位不到就拒绝生成并说明原因），以及 **check 能把草稿里的
 * 坏 chip 逐颗点出来**（含「长得像 chip 但解析不开」的那类）。
 * 这一组存在的原因：模型手写 chip 的 path 全靠拼，【目标】/教学 这类拼法定位不到，
 * 学习者点开是一片空——把拼路径从模型手里拿走。
 */
import { describe, expect, it } from 'vitest'

import type { LearnStore } from '../src/learn/types'
import { docNode, makeV4Store } from './v4/storeFixture'
import { createChipOps } from '../src/learn/ops/chip'
import { wsRelOf } from '../src/learn/workspace'
import { nodeDocPath } from '../src/learn/store/assets'
import { parseChipToken } from '../src/lib/chipSyntax'
import { tabRefFromChip } from '../src/learn/chipRef'
import { setLiveLearnStore } from '../src/learn/store/live'
import { deliveryChipOf } from '../src/components/agent/panel/deliveryChip'

const NOW = 1700000000000

function fixture(): LearnStore {
  const note1 = { id: 'n1', goalId: 'g1', kind: 'note' as const, title: '错题本', createdAt: NOW, updatedAt: NOW, data: { content: '错题' } }
  const note2 = { id: 'n2', goalId: 'g1', kind: 'note' as const, title: '摘录', createdAt: NOW, updatedAt: NOW, data: { content: '摘录' } }
  const superdoc = { id: 's1', goalId: 'g1', kind: 'superdoc' as const, title: '句号计数器', createdAt: NOW, updatedAt: NOW, data: { html: '<p>x</p>' } }
  const exam = { id: 'ex1', goalId: 'g1', kind: 'exam' as const, title: '极限小测', createdAt: NOW, updatedAt: NOW, data: { examKind: 'quiz' as const, level: 'easy' as const, minutes: 0, questions: [], attempts: [{ id: 'at1' }] } }
  return {
    ...makeV4Store(
      [docNode('r1', '微积分', 'g1', '微积分的正文'), docNode('c1', '极限', 'g1', '极限的正文'), note1, note2, superdoc, exam] as any[],
      [{ id: 'g1', title: '微积分', question: '弄懂微积分', rootNodeId: 'r1', createdAt: NOW, updatedAt: NOW }],
      [
        { from: 'r1', to: 'c1', createdAt: NOW },
        { from: 'c1', to: 'n1', createdAt: NOW },
        { from: 'c1', to: 'n2', createdAt: NOW },
        { from: 'c1', to: 's1', createdAt: NOW },
        { from: 'c1', to: 'ex1', createdAt: NOW },
      ],
    ),
    activeNodeId: 'c1',
  }
}
function chipWith(store = fixture()) {
  const deps = { getLatest: () => store, set: () => {}, nodeId: () => 'c1', goalId: () => 'g1' }
  return createChipOps(deps as Parameters<typeof createChipOps>[0])
}

describe('chip.build：生成的 chip 一定定位得到', () => {
  it('doc：省略 path 落当前节点，payload 带 nodeId、磁盘路径与标题', () => {
    const store = fixture()
    const r = chipWith(store).build({ type: 'doc' }) as { ok: boolean; chip: string; title: string }
    expect(r.ok).toBe(true)
    expect(r.chip.startsWith('#[{')).toBe(true)
    expect(r.chip).toContain('"nodeId":"c1"')
    // path 是渲染端（tabRefFromChip）认的磁盘路径，不是「目标/节点」寻址标签
    expect(r.chip).toContain(nodeDocPath(store, 'c1', { kind: 'teaching' })!)
    expect(r.title).toBe('极限')
    expect(parseChipToken(r.chip)?.nodeId).toBe('c1')
  })

  it('super：完整名 superdoc 与缩写 super 等价（别名兼容）', () => {
    const store = fixture()
    const ops = chipWith(store)
    const short = ops.build({ type: 'super', name: '句号计数器' }) as { ok: boolean; chip: string }
    const full = ops.build({ type: 'superdoc', name: '句号计数器' }) as { ok: boolean; chip: string; problem?: string }
    expect(full.ok).toBe(true)
    expect(full.chip).toBe(short.chip)
    expect(full.problem).toBeUndefined()
  })

  it('doc：写标题也指得明白（与 doc.* 同一套寻址）', () => {
    const store = fixture()
    const r = chipWith(store).build({ type: 'doc', path: '微积分' }) as { ok: boolean; chip: string }
    expect(r.ok).toBe(true)
    expect(r.chip).toContain('"nodeId":"r1"')
    expect(r.chip).toContain(nodeDocPath(store, 'r1', { kind: 'teaching' })!)
  })

  it('可救的别名拼法（极限/教学）被规范化成磁盘路径；彻底编造的（【极限】/教学）拒绝生成并带候选', () => {
    const store = fixture()
    const ops = chipWith(store)
    const aliased = ops.build({ type: 'doc', path: '极限/教学' }) as { ok: boolean; chip: string }
    expect(aliased.ok).toBe(true)
    expect(aliased.chip).toContain('"nodeId":"c1"')
    expect(aliased.chip).toContain(nodeDocPath(store, 'c1', { kind: 'teaching' })!)
    const fabricated = ops.build({ type: 'doc', path: '【极限】/教学' }) as { ok: boolean; problem: string }
    expect(fabricated.ok).toBe(false)
    expect(fabricated.problem).toContain('没有')
  })

  it('doc：没有 nodeId 时按数据树标题路径兜底，兼容交付账里的「根/节点」写法', () => {
    const store = fixture()
    expect(tabRefFromChip(store, { type: 'doc', path: '微积分' })).toEqual({ kind: 'teach', nodeId: 'r1' })
    expect(tabRefFromChip(store, { type: 'doc', path: '微积分/极限' })).toEqual({ kind: 'teach', nodeId: 'c1' })
    expect(tabRefFromChip(store, { type: 'doc', path: '微积分/极限/教学' })).toEqual({
      kind: 'teach',
      nodeId: 'c1',
    })
  })

  it('交付账只记标题链时能还原成正确 target（含省略根路径与超级文档）', () => {
    const store = fixture()
    store.nodes.o1 = {
      id: 'o1',
      goalId: 'g1',
      kind: 'outline',
      title: '大纲',
      createdAt: NOW,
      updatedAt: NOW,
      data: { intro: '', children: [] },
    }
    store.edges = [...store.edges, { from: 'r1', to: 'o1', createdAt: NOW }]
    setLiveLearnStore(store)
    try {
      expect(deliveryChipOf({ path: '微积分', action: 'updated' }, 'g1')).toMatchObject({
        type: 'doc',
        nodeId: 'r1',
      })
      expect(deliveryChipOf({ path: '极限', action: 'updated' }, 'g1')).toMatchObject({
        type: 'doc',
        nodeId: 'c1',
      })
      // 节点本身就叫「大纲」时不能被当成类型后缀砍掉
      expect(deliveryChipOf({ path: '微积分/大纲', action: 'updated' }, 'g1')).toMatchObject({
        type: 'outline',
        nodeId: 'o1',
      })
      expect(deliveryChipOf({ path: '极限/句号计数器', action: 'updated' }, 'g1')).toEqual({
        type: 'super',
        nodeId: 'c1',
        name: '句号计数器',
        goalId: 'g1',
      })
    } finally {
      setLiveLearnStore(null)
    }
  })

  it('note：两份笔记必须指名；指了不存在的也拒绝', () => {
    const ops = chipWith()
    const ambiguous = ops.build({ type: 'note' }) as { ok: boolean; problem: string }
    expect(ambiguous.ok).toBe(false)
    expect(ambiguous.problem).toContain('错题本')
    const good = ops.build({ type: 'note', note: '摘录' }) as { ok: boolean; chip: string }
    expect(good.ok).toBe(true)
    expect(good.chip).toContain('"note":"摘录"')
    const bad = ops.build({ type: 'note', note: '不存在' }) as { ok: boolean; problem: string }
    expect(bad.ok).toBe(false)
  })

  it('super：名字要真实存在', () => {
    const ops = chipWith()
    const good = ops.build({ type: 'super', name: '句号计数器' }) as { ok: boolean; chip: string }
    expect(good.ok).toBe(true)
    expect(good.chip).toContain('"name":"句号计数器"')
    const bad = ops.build({ type: 'super', name: '没有的' }) as { ok: boolean; problem: string }
    expect(bad.ok).toBe(false)
  })

  it('exam / attempt：examId 缺省取当前节点最新一份；attemptId 要真实存在', () => {
    const ops = chipWith()
    const exam = ops.build({ type: 'exam' }) as { ok: boolean; chip: string }
    expect(exam.ok).toBe(true)
    expect(exam.chip).toContain('"examId":"ex1"')
    const attempt = ops.build({ type: 'attempt', attemptId: 'at1' }) as { ok: boolean; chip: string }
    expect(attempt.ok).toBe(true)
    const badAttempt = ops.build({ type: 'attempt', attemptId: 'nope' }) as { ok: boolean; problem: string }
    expect(badAttempt.ok).toBe(false)
  })

  it('ws：path 用 workspace 回执的 rel（落在节点基目录下），彻底乱拼的拒绝', () => {
    const store = fixture()
    const ops = chipWith(store)
    const base = wsRelOf(store, 'c1')!
    const good = ops.build({ type: 'ws', path: base + '/报告.md' }) as { ok: boolean; chip: string }
    expect(good.ok).toBe(true)
    expect(good.chip).toContain('"nodeId":"c1"')
    const bad = ops.build({ type: 'ws', path: '乱写的目录/报告.md' }) as { ok: boolean; problem: string }
    expect(bad.ok).toBe(false)
  })

  it('web / local：url 要解析得开且只认 http(s)；local 只要带绝对路径', () => {
    const ops = chipWith()
    const web = ops.build({ type: 'web', url: 'https://example.com/a' }) as { ok: boolean; chip: string }
    expect(web.ok).toBe(true)
    const badUrl = ops.build({ type: 'web', url: '不是网址' }) as { ok: boolean }
    expect(badUrl.ok).toBe(false)
    const local = ops.build({ type: 'local', path: 'C:\\Users\\me\\资料.csv' }) as { ok: boolean; chip: string }
    expect(local.ok).toBe(true)
  })

  it('认不出的 type 拒绝并把可用的列出来', () => {
    const r = chipWith().build({ type: 'chip' }) as { ok: boolean; problem: string }
    expect(r.ok).toBe(false)
    expect(r.problem).toContain('doc')
  })
})

describe('chip.check：交付前自查', () => {
  it('好坏混合：valid / invalid / problems 各归各位', () => {
    const ops = chipWith()
    const good = (ops.build({ type: 'doc' }) as { ok: boolean; chip: string }).chip
    const r = ops.check('看这两份：' + good + ' 和 #[{type:"doc", path:"不存在"}]') as {
      total: number
      valid: number
      invalid: number
      problems: Array<{ chip: string; problem: string }>
    }
    expect(r.total).toBe(2)
    expect(r.valid).toBe(1)
    expect(r.invalid).toBe(1)
    expect(r.problems[0].problem).toContain('定位不到')
  })

  it('长得像 chip 但解析不开的单独计数（type 认不出也算）', () => {
    const r = chipWith().check('x #[{type:"nope"}] y') as { total: number; unparsed?: number }
    expect(r.total).toBe(0)
    expect(r.unparsed).toBe(1)
  })

  it('全好的草稿给一句可以交付', () => {
    const ops = chipWith()
    const good = (ops.build({ type: 'doc', path: '微积分' }) as { ok: boolean; chip: string }).chip
    const r = ops.check('交付：' + good) as { valid: number; invalid: number; note: string }
    expect(r.valid).toBe(1)
    expect(r.invalid).toBe(0)
    expect(r.note).toContain('可以交付')
  })
})

describe('chip 点击打开：attempt 型还原成考试副本页签', () => {
  it('attempt 与带 attemptId 的 exam 都开出 {kind:exam}；attempt 不存在则打不开', () => {
    const store = fixture()
    expect(tabRefFromChip(store, { type: 'attempt', nodeId: 'c1', examId: 'ex1', attemptId: 'at1' })).toEqual({
      kind: 'exam',
      nodeId: 'ex1',
      attemptId: 'at1',
    })
    expect(
      tabRefFromChip(store, { type: 'exam', nodeId: 'c1', examId: 'ex1', attemptId: 'at1' }),
    ).toMatchObject({ kind: 'exam', attemptId: 'at1' })
    // attemptId 不在 history 里：宁可打不开，也不开一张「试卷已被删」的空页签
    expect(tabRefFromChip(store, { type: 'exam', examId: 'ex1', attemptId: 'nope' })).toBeNull()
    // 试卷原件（不带 attemptId）没有页签形态：opener 对它走考试窗口
    expect(tabRefFromChip(store, { type: 'exam', examId: 'ex1' })).toBeNull()
  })

  it('attempt 型宽容解析：省略 examId/attemptId 或按节点/路径反查试卷记录', () => {
    const store = fixture()
    // 1. 仅传 attemptId，能全局反查出 exam
    expect(tabRefFromChip(store, { type: 'attempt', attemptId: 'at1' })).toEqual({
      kind: 'exam',
      nodeId: 'ex1',
      attemptId: 'at1',
    })
    // 2. 仅传 examId，未传 attemptId，默认取最新一次考试
    expect(tabRefFromChip(store, { type: 'attempt', examId: 'ex1' })).toEqual({
      kind: 'exam',
      nodeId: 'ex1',
      attemptId: 'at1',
    })
    // 3. 仅传 nodeId，能找到该节点试卷并取最新一次考试
    expect(tabRefFromChip(store, { type: 'attempt', nodeId: 'c1' })).toEqual({
      kind: 'exam',
      nodeId: 'ex1',
      attemptId: 'at1',
    })
    // 4. 仅传 path（如 极限 或 极限/试卷），能找到试卷并取最新一次考试
    expect(tabRefFromChip(store, { type: 'attempt', path: '微积分/极限/试卷' })).toEqual({
      kind: 'exam',
      nodeId: 'ex1',
      attemptId: 'at1',
    })
  })

  it('chip.build 对 attempt 的增强：支持仅凭 attemptId 反查试卷，且将带有 attemptId 的 exam 规整为 attempt', () => {
    const store = fixture()
    const ops = chipWith(store)
    // 仅凭 attemptId
    const res1 = ops.build({ type: 'attempt', attemptId: 'at1' }) as { ok: boolean; chip: string }
    expect(res1.ok).toBe(true)
    expect(res1.chip).toContain('"type":"attempt"')
    expect(res1.chip).toContain('"examId":"ex1"')
    expect(res1.chip).toContain('"attemptId":"at1"')

    // type 为 exam 但带了 attemptId，规整为 attempt
    const res2 = ops.build({ type: 'exam', examId: 'ex1', attemptId: 'at1' }) as { ok: boolean; chip: string }
    expect(res2.ok).toBe(true)
    expect(res2.chip).toContain('"type":"attempt"')
    expect(res2.chip).toContain('"attemptId":"at1"')
  })
})




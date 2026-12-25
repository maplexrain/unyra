import { describe, it, expect } from 'vitest'
import { auditCourse } from '../src/learn/classroom/audit'
import { VISUAL_VERB_WHITELIST } from '../src/learn/classroom/verbs'
import { BUILTIN_ANIMATIONS } from '../src/learn/classroom/registry'
import { CLASSROOM_COURSE_EXAMPLE, CLASSROOM_LAYOUT } from '../src/learn/classroom/contract'

/** Deep-copy the contract's minimal example as a base, then break each item one by one to check the audit holds up */
const okCourse = () => JSON.parse(JSON.stringify(CLASSROOM_COURSE_EXAMPLE))

describe('classroom course audit（写入校验 + 静态体检）', () => {
  it('契约示例本身是干净样本', () => {
    const r = auditCourse(okCourse())
    expect(r.errors).toEqual([])
    expect(r.warnings).toEqual([])
    expect(r.stats).toEqual({ scenes: 2, actions: 12, speaks: 5, visuals: 4 })
    // The example itself must first follow "opening intro, visuals before speech, closing wrap-up"
    expect((CLASSROOM_COURSE_EXAMPLE.scenes[0].actions[0] as { type: string }).type).toBe('visual')
    expect(JSON.stringify(CLASSROOM_COURSE_EXAMPLE)).not.toContain('checkpoint')
    const lastScene = CLASSROOM_COURSE_EXAMPLE.scenes.at(-1)!
    expect(lastScene.actions.at(-1)).toMatchObject({ type: 'speak' })
    expect((lastScene.actions.at(-1) as { text: string }).text).toContain('see you next time')
  })

  it('自造 beats 字段（缺 actions）被点名纠错', () => {
    const c = okCourse() as Record<string, unknown>
    const scene = (c.scenes as Array<Record<string, unknown>>)[0]
    scene.beats = scene.actions
    delete scene.actions
    const r = auditCourse(c)
    expect(r.errors.length).toBe(1)
    expect(r.errors[0]).toContain('actions')
    expect(r.errors[0]).toContain('beats')
  })

  it('data-anim 名想当然填进 verb：slideInUp 不在白名单，slideInTop 在', () => {
    const c = okCourse()
    const actions = (c.scenes as Array<{ actions: Array<Record<string, unknown>> }>)[0].actions
    actions[1].verb = 'slideInUp'
    expect(auditCourse(c).errors.some((e) => e.includes('slideInUp'))).toBe(true)
    actions[1].verb = 'slideInTop'
    expect(auditCourse(c).errors).toEqual([])
  })

  it('未知 verb 拒绝', () => {
    const c = okCourse()
    const actions = (c.scenes as Array<{ actions: Array<Record<string, unknown>> }>)[0].actions
    actions[1].verb = 'wiggleOut'
    const r = auditCourse(c)
    expect(r.errors.some((e) => e.includes('wiggleOut') && e.includes('whitelist'))).toBe(true)
  })

  it('悬空 target（html 里没有对应 id）拒绝', () => {
    const c = okCourse()
    const actions = (c.scenes as Array<{ actions: Array<Record<string, unknown>> }>)[0].actions
    actions[1].target = 'ghost-card'
    expect(auditCourse(c).errors.some((e) => e.includes('ghost-card'))).toBe(true)
  })

  it('缺 html / 缺 id 拒绝；未知 action type 拒绝', () => {
    const c = okCourse()
    const scene = (c.scenes as Array<Record<string, unknown>>)[0]
    delete scene.html
    const r1 = auditCourse(c)
    expect(r1.errors.some((e) => e.includes('.html'))).toBe(true)

    const c2 = okCourse()
    const s2 = (c2.scenes as Array<Record<string, unknown>>)[0]
    delete s2.id
    expect(auditCourse(c2).errors.some((e) => e.includes('.id'))).toBe(true)

    const c3 = okCourse()
    const actions = (c3.scenes as Array<{ actions: Array<Record<string, unknown>> }>)[0].actions
    actions.push({ type: 'zoom', target: 'answer' })
    expect(auditCourse(c3).errors.some((e) => e.includes('"zoom"'))).toBe(true)
  })

  it('字幕纪律：长句与句号不再给 warning，subtitle 不一致仍被点名', () => {
    const c = okCourse()
    const actions = (c.scenes as Array<{ actions: Array<Record<string, unknown>> }>)[0].actions
    const speaks = actions.filter((a) => a.type === 'speak')
    speaks[0].text = '这是一个非常非常非常长并且还带了句号的讲解句子啊。'
    speaks[1].subtitle = '跟 text 不一样'
    const r = auditCourse(c)
    expect(r.errors).toEqual([])
    expect(r.warnings.some((w) => w.includes('period'))).toBe(false)
    expect(r.warnings.some((w) => w.includes('20'))).toBe(false)
    expect(r.warnings.some((w) => w.includes('subtitle'))).toBe(true)
  })

  it('data-hidden 死锁与 appear 对可见元素无效都给 warning', () => {
    const c = okCourse()
    const scene = (c.scenes as Array<{ html: string; actions: Array<Record<string, unknown>> }>)[0]
    scene.actions = scene.actions.filter((a) => !(a.type === 'visual' && a.target === 'question'))
    const r1 = auditCourse(c)
    expect(r1.warnings.some((w) => w.includes('question') && w.includes('never woken'))).toBe(true)

    const c2 = okCourse()
    const s2 = (c2.scenes as Array<{ html: string; actions: Array<Record<string, unknown>> }>)[0]
    s2.html = s2.html.replace('<div id="question" data-hidden>', '<div id="question">')
    const r2 = auditCourse(c2)
    expect(r2.errors).toEqual([])
    expect(r2.warnings.some((w) => w.includes('appear') && w.includes('question'))).toBe(true)
  })

  it('属性值里含 > 不会截断标签扫描：data-hidden 不被误报成可见', () => {
    const c = okCourse()
    const scene = (c.scenes as Array<{ html: string; actions: Array<Record<string, unknown>> }>)[0]
    scene.html =
      '<ui-formula id="s3-pow" title="任意幂统一成以 e 为底" ' +
      'latex="a^{b}=e^{b\\ln a}\\qquad(a>0)" desc="底和指数都在变时，这是唯一的入口" tone="seal" data-hidden></ui-formula>'
    scene.actions = [{ type: 'visual', verb: 'appear', target: 's3-pow', blocking: true }]
    const r = auditCourse(c)
    expect(r.errors).toEqual([])
    expect(r.warnings.some((w) => w.includes('s3-pow') && w.includes('没声明 data-hidden'))).toBe(false)
  })

  it('有讲解没动效的画面给 warning；course 未知顶层字段给 warning', () => {
    const c = okCourse()
    const scene = (c.scenes as Array<{ actions: Array<Record<string, unknown>> }>)[0]
    scene.actions = scene.actions.filter((a) => a.type === 'speak')
    ;(c as Record<string, unknown>).bogusField = 1
    const r = auditCourse(c)
    expect(r.errors).toEqual([])
    expect(r.warnings.some((w) => w.includes('no') && w.includes('visual'))).toBe(true)
    expect(r.warnings.some((w) => w.includes('bogusField'))).toBe(true)
  })

  it('course 形状不对一步拒回（缺 scenes / 根本不是对象）', () => {
    expect(auditCourse({ title: '只有标题' }).errors[0]).toContain('scenes')
    expect(auditCourse(null).errors.length).toBe(1)
    expect(auditCourse('course').errors.length).toBe(1)
  })

  it('html 藏 <script> 或 on* 内联事件直接拒存（渲染器 innerHTML 不挡 on*）', () => {
    const c = okCourse()
    const scene = (c.scenes as Array<{ html: string; actions: unknown[] }>).at(-1)!
    scene.html = '<div id="x" onclick="alert(1)">点我</div>'
    expect(auditCourse(c).errors.some((e) => e.includes('on*'))).toBe(true)
    scene.html = '<div id="x">文本</div><script>steal()</script>'
    expect(auditCourse(c).errors.some((e) => e.includes('<script>'))).toBe(true)
    // Non-event attributes like data-on-click must not be flagged
    scene.html = '<div id="x" data-on-click="no">ok</div>'
    scene.actions = []
    expect(auditCourse(c).errors).toEqual([])
  })

  it('动词白名单覆盖 registry 的全部 data-anim 名（pulse 除外：它是状态动词）', () => {
    for (const def of BUILTIN_ANIMATIONS) {
      if (def.verb === 'pulse') continue
      expect(VISUAL_VERB_WHITELIST.has(def.verb)).toBe(true)
    }
    expect(VISUAL_VERB_WHITELIST.has('appear')).toBe(true)
    expect(VISUAL_VERB_WHITELIST.has('slideInUp')).toBe(false)
  })

  it('布局常量契约齐备（画布 / padding / 预设类）', () => {
    expect(CLASSROOM_LAYOUT.canvas).toContain('1920')
    expect(CLASSROOM_LAYOUT.padding).toContain('120px')
    const names = CLASSROOM_LAYOUT.presetClasses.map((p) => p.name)
    for (const cls of ['stage-header', 'stage-title', 'stage-center', 'stage-top-title']) {
      expect(names).toContain(cls)
    }
  })
})




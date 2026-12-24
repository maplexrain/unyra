/**
 * Unit cases for the workflow registry: three tiers, same-name override, template rendering, read-back validation.
 *
 * Its failure mode is "the agent registered a workflow but it does not show in the list / the instruction
 * placeholder was not substituted on trigger" — neither raises an error; the user just feels "the tutor
 * did not understand". Putting a tier in the wrong layer directly decides whether other goals can use it.
 */
import { describe, expect, it } from 'vitest'

import { WORKFLOWS_GUIDE } from '../src/learn/ai/workflowsGuide'
import { buildState } from '../src/learn/store/stateFile'
import { emptyLearnStore } from '../src/learn/store/empty'
import type { LearnStore } from '../src/learn/types'
import {
  builtinWorkflowRows,
  findWorkflow,
  listWorkflowRows,
  normalizeWorkflowEntries,
  removeWorkflow,
  renderWorkflowInstruction,
  upsertWorkflow,
  workflowModules,
  workflowPrep,
  WORKFLOW_NAME_MAX,
} from '../src/learn/workflows'

const AT = 1700000000000

const store = (workflows?: LearnStore['workflows']): LearnStore => ({
  ...emptyLearnStore(),
  ...(workflows ? { workflows } : {}),
})

describe('内置工作流', () => {
  it('内置工作流都在：开讲、生成结构、出卷、阅卷、了解、超级实验室、修复函数图像、压缩上下文、浏览器操作、生成互动课堂（伪编译已退役）', () => {
    const rows = builtinWorkflowRows()
    expect(rows.map((r) => r.id)).toEqual([
      'teach-node',
      'outline',
      'classroom',
      'exam',
      'exam-grade',
      'explain',
      'superlab',
      'plot-fix',
      'compact',
      'browser-use',
      'images-to-pdf',
      'file-content',
    ])
    for (const r of rows) {
      expect(r.tier).toBe('builtin')
      expect(r.instruction.trim()).not.toBe('')
    }
  })

  it('生成结构：指令是标准函数调用，规程是学习路线文档 + learn 入口，不预建子文档', () => {
    const row = builtinWorkflowRows().find((r) => r.id === 'outline')
    expect(row).toBeTruthy()
    expect(row?.params).toEqual(['target'])

    const text = renderWorkflowInstruction(row!.instruction, { target: '极限的定义' })
    expect(text).toBe('## Use skill `workflow-outline` ("Generate structure").\n- Target node: 极限的定义')

    // Built-in procedures ship with the full static prompt: the route is a single document, chapters are declared via the learn entry
    expect(WORKFLOWS_GUIDE).toContain('learning-route teaching document')
    expect(WORKFLOWS_GUIDE).toContain('unyra:learn')
    expect(WORKFLOWS_GUIDE).toContain('never create nodes')
    expect(WORKFLOWS_GUIDE).not.toContain('再在它下面直接挂章节子文档')
    expect(WORKFLOWS_GUIDE).toContain('Chapter X')
  })

  it('图片转 PDF：从列表空跑不可用，必须由图片清单触发', () => {
    const row = builtinWorkflowRows().find((r) => r.id === 'images-to-pdf')
    expect(row).toBeTruthy()
    expect(row?.params).toEqual(['images'])
    expect(row?.runnable).toBe(false)
    expect(renderWorkflowInstruction(row!.instruction, { images: 'a.png\nb.png' })).toContain('a.png\nb.png')
  })

  it('文件内容生成：由文件节点触发，不能从列表空跑', () => {
    const row = builtinWorkflowRows().find((r) => r.id === 'file-content')
    expect(row).toBeTruthy()
    expect(row?.params).toEqual(['spec', 'node', 'url', 'doc'])
    expect(row?.runnable).toBe(false)
    const text = renderWorkflowInstruction(row!.instruction, {
      spec: 'exam',
      node: 'n1',
      url: '@files/a.exam.xml',
      doc: 'd1',
    })
    expect(text).toContain('Content-generation spec: exam')
    expect(text).toContain('Target file node: n1')
    expect(text).toContain('Source document: d1')
    expect(text).toContain('skill=workflow-file-content')
    expect(text).not.toContain('{{')
  })

  it('问询类（开讲/出卷/超级实验室）触发前响铃；阅卷不能从列表直接跑', () => {
    const rows = builtinWorkflowRows()
    const byId = new Map(rows.map((r) => [r.id, r]))
    // The ones whose first step is "ask the user via api.ask" all carry prep: 'ask' — the form sits above
    // the input box; while the user stares at the doc they can neither hear nor see it, so these cues make it visible
    expect(byId.get('teach-node')?.prep).toBe('ask')
    expect(byId.get('superlab')?.prep).toBe('ask')
    // Exam creation is in this tier too: type and difficulty are now asked of the user by the tutor
    // (this refactor removed the pickers from the UI), so it has no placeholder and is runnable from the list
    expect(byId.get('exam')?.prep).toBe('ask')
    expect(byId.get('exam')?.params).toEqual(['target'])
    // Grading needs someone to submit first: running it empty from the list only yields "no exam to review"
    expect(byId.get('exam-grade')?.runnable).toBe(false)
    // Plot fix is triggered by the error card (error, range, source are all computed by the trigger side);
    // it likewise cannot run empty — the fix lands straight in the doc, 'show' just beeps once
    expect(byId.get('plot-fix')?.runnable).toBe(false)
    expect(byId.get('plot-fix')?.prep).toBe('show')
    expect(byId.get('plot-fix')?.params).toEqual(['target', 'nodeTitle', 'reason', 'range', 'start', 'end', 'source'])
  })

  it('触发前只做响铃：带 prep 的响，没带的不响；主栏一概不动', () => {
    // 'ask': the first step is a form above the input box; while the user stares at the doc they can't hear it — beep to remind them
    expect(workflowPrep('ask')).toEqual({ beep: true })
    // 'show' (pseudo-compile / explain): the deliverable is right where they are looking; beep once so they know the result is in the chat
    expect(workflowPrep('show')).toEqual({ beep: true })
    // Those without prep (compact / grading / browser ops): no beep at all — the user invoked it themselves
    expect(workflowPrep(undefined)).toEqual({ beep: false })
    // Matches the built-in table: the ones that beep are exactly those carrying prep
    const beeping = builtinWorkflowRows()
      .filter((r) => workflowPrep(r.prep).beep)
      .map((r) => r.id)
    expect(beeping).toEqual([
      'teach-node',
      'outline',
      'classroom',
      'exam',
      'explain',
      'superlab',
      'plot-fix',
    ])
    // The takeMain rule was removed along with api.ui.switchMain: nobody is allowed to touch the user's main pane
    expect(builtinWorkflowRows().some((r) => 'takeMain' in workflowPrep(r.prep))).toBe(false)
  })

  it('了解指令：标准函数调用（四个参数整行列出），规程在 WORKFLOWS_GUIDE 里', () => {
    const row = builtinWorkflowRows().find((r) => r.id === 'explain')
    expect(row).toBeTruthy()
    // Target node, term, occurrence and snippet are all filled in by the trigger side: missing any one it would guess — and a wrong guess annotates the wrong spot
    expect(row?.params).toEqual(['target', 'term', 'occurrence', 'snippet'])
    expect(row?.runnable).toBe(false)
    expect(row?.prep).toBe('show')
    const text = renderWorkflowInstruction(row?.instruction ?? '', {
      target: 'n1',
      term: '夹逼定理',
      occurrence: 2,
      snippet: '用夹逼定理可以求这个极限',
    })
    expect(text).toContain('## Use skill `workflow-explain` ("Understand").')
    expect(text).toContain('- Target node: n1')
    expect(text).toContain('- Term: 夹逼定理')
    expect(text).toContain('- Occurrence: 2')
    expect(text).toContain('- Selected text: 用夹逼定理可以求这个极限')
    // No placeholder may remain: leftovers get copied into the annotation as body text by the model
    expect(text).not.toContain('{{')
    // The delivery action lives in the procedure: annotations go through the doc node's data.annotations (written back via api.node.update)
    expect(WORKFLOWS_GUIDE).toContain('data.annotations')
    // The explanation hangs beside the passage the user is looking at; do not yank their gaze to the chat pane (same as pseudo-compile)
    expect(text).not.toContain('switchMain')
  })
})

describe('登记与三级分级', () => {
  it('create 缺省落目标级；tier: global 落全局层', () => {
    const a = upsertWorkflow(store(), 'goal', 'g1', { name: '流程甲', instruction: '第一步' }, AT)
    expect(a.ok).toBe(true)
    if (!a.ok) return
    expect(a.store.workflows?.byGoal?.g1).toHaveLength(1)
    expect(a.store.workflows?.global).toHaveLength(0)

    const b = upsertWorkflow(a.store, 'global', 'g1', { name: '流程乙', instruction: '第二步' }, AT + 1)
    expect(b.ok).toBe(true)
    if (!b.ok) return
    expect(b.store.workflows?.global).toHaveLength(1)
    expect(b.store.workflows?.global?.[0].name).toBe('流程乙')
  })

  it('同名同级是覆盖（大小写不敏感）；不同级互不干扰', () => {
    let s = store()
    const r1 = upsertWorkflow(s, 'goal', 'g1', { name: '摸底', instruction: 'v1' }, AT)
    if (!r1.ok) return
    s = r1.store
    const r2 = upsertWorkflow(s, 'goal', 'g1', { name: '摸底', instruction: 'v2' }, AT + 1)
    if (!r2.ok) return
    s = r2.store
    expect(r2.updated).toBe(true)
    expect(s.workflows?.byGoal?.g1).toHaveLength(1)
    expect(s.workflows?.byGoal?.g1?.[0].instruction).toBe('v2')
    // A name already used at goal tier may have another entry at the global layer (lookup order: builtin → global → goal)
    const r3 = upsertWorkflow(s, 'global', 'g1', { name: '摸底', instruction: '全局版' }, AT + 2)
    if (!r3.ok) return
    s = r3.store
    const found = findWorkflow(s, 'g1', '摸底')
    expect(found?.tier).toBe('global')
  })

  it('校验：缺名、缺指令、名字超长都会被拒并给出原因', () => {
    expect(upsertWorkflow(store(), 'goal', 'g1', { instruction: 'x' }, AT).ok).toBe(false)
    expect(upsertWorkflow(store(), 'goal', 'g1', { name: '甲' }, AT).ok).toBe(false)
    const long = upsertWorkflow(store(), 'goal', 'g1', { name: '甲'.repeat(WORKFLOW_NAME_MAX + 1), instruction: 'x' }, AT)
    expect(long.ok).toBe(false)
    if (long.ok) return
    expect(long.error).toContain('at most 64 characters')
  })
})

describe('查找与列表', () => {
  it('按 id 或名字都能找到（大小写不敏感），内置优先', () => {
    let s = store()
    const r = upsertWorkflow(s, 'goal', 'g1', { name: '开讲（自定义）', instruction: 'x' }, AT)
    if (!r.ok) return
    s = r.store
    // Different name from the built-in "teach"; lookup by id works
    expect(findWorkflow(s, 'g1', r.entry.id)?.name).toBe('开讲（自定义）')
    // Name lookup is case-insensitive
    expect(findWorkflow(s, 'g1', '开讲（自定义）'.toUpperCase())?.id).toBe(r.entry.id)
    // Built-ins are found by both id and name
    expect(findWorkflow(s, 'g1', 'teach-node')?.tier).toBe('builtin')
    expect(findWorkflow(s, 'g1', 'Start lecture')?.tier).toBe('builtin')
  })

  it('listWorkflowRows 的目标级只属于给定目标；goalId 为空时没有目标级', () => {
    let s = store()
    const r1 = upsertWorkflow(s, 'goal', 'g1', { name: '目标一级', instruction: 'x' }, AT)
    if (!r1.ok) return
    s = r1.store
    const r2 = upsertWorkflow(s, 'global', 'g1', { name: '全局级', instruction: 'x' }, AT + 1)
    if (!r2.ok) return
    s = r2.store
    const withGoal = listWorkflowRows(s, 'g1')
    expect(withGoal.filter((r) => r.tier === 'goal').map((r) => r.name)).toEqual(['目标一级'])
    const withoutGoal = listWorkflowRows(s, null)
    expect(withoutGoal.some((r) => r.tier === 'goal')).toBe(false)
    expect(withoutGoal.some((r) => r.name === '全局级')).toBe(true)
  })
})

describe('删除与模板渲染', () => {
  it('removeWorkflow 按 id 删（全局与各级目标都找一遍）；没有就原样返回', () => {
    let s = store()
    const r = upsertWorkflow(s, 'global', 'g1', { name: '要删的', instruction: 'x' }, AT)
    if (!r.ok) return
    s = r.store
    const next = removeWorkflow(s, r.entry.id)
    expect(next.workflows?.global).toHaveLength(0)
    expect(removeWorkflow(s, '不存在的 id')).toBe(s)
  })

  it('renderWorkflowInstruction 换掉占位符；没给的参数整行省略（可选参数的标准语义）', () => {
    const NL = String.fromCharCode(10)
    expect(
      renderWorkflowInstruction('## 使用「X」工作流。' + NL + '- 标题: {{title}}' + NL + '- 类型: {{kind}}', { title: '极限' }),
    ).toBe('## 使用「X」工作流。' + NL + '- 标题: 极限')
    expect(renderWorkflowInstruction('没有占位符', undefined)).toBe('没有占位符')
    // The params table is entirely absent = every placeholder went unmatched: param lines are omitted one by one; {{placeholder}} is never sent to the model as-is
    expect(
      renderWorkflowInstruction('## 使用「X」工作流。' + NL + '- 标题: {{title}}', undefined),
    ).toBe('## 使用「X」工作流。')
    expect(renderWorkflowInstruction('{{kind}}', { kind: 'quiz' })).toBe('quiz')
    // Even real double braces inside a param value are not mistaken for placeholders and stripped (the criterion is a placeholder absent from the params table)
    const braces = 'a' + '{{x}}' + 'b'
    expect(renderWorkflowInstruction('代码：{{code}}', { code: braces })).toContain('{{x}}')
  })
})

describe('读回校验 normalizeWorkflowEntries', () => {
  it('形状不对的丢掉、同名的只认第一份、id 缺失补一个', () => {
    const items = normalizeWorkflowEntries([
      { id: 'a', name: '甲', instruction: 'x' },
      { name: '缺指令' },
      { name: '甲', instruction: '重复的' },
      { name: '乙', instruction: 'y', createdAt: 1, updatedAt: 2 },
      '不是对象',
    ])
    expect(items.map((i) => i.name)).toEqual(['甲', '乙'])
    expect(items[1].id).not.toBe('')
    expect(items[1].createdAt).toBe(1)
  })

  it('不是数组给空', () => {
    expect(normalizeWorkflowEntries(null)).toEqual([])
    expect(normalizeWorkflowEntries('x')).toEqual([])
  })
})

describe('导师冷启动：模糊请求 + 空拓扑', () => {
  it('结构规程冷启动默认直出、必要时 ask、再 search、再写路线文档，章节用 learn 入口且禁止预建', () => {
    const guide = WORKFLOWS_GUIDE
    expect(guide).toContain('Cold-start branch (judge first; if hit, complete the whole branch)')
    expect(guide).toContain('no `kind:\'doc\'` teaching document node')
    expect(guide).toContain('api.ask')
    expect(guide).toContain('api.web.search')
    expect(guide).toContain('one learning-route teaching document')
    expect(guide).toContain('unyra:learn')
    expect(guide).toContain("api.node.create({ kind: 'doc', parentId: targetId })")
    expect(guide).not.toContain('再在它下面直接挂章节子文档')
    expect(guide).not.toContain('大纲节点')
    expect(guide).toContain('default straight through, do not block on a form')
    expect(guide).toContain('at most 2 questions')
  })
})

describe('思考档位唯一性（三态配置已删）', () => {
  it('工作流行不再带档位字段；state.json 也不再写 efforts（旧键读回即弃、下次落盘消失）', () => {
    for (const r of builtinWorkflowRows()) expect('effort' in r).toBe(false)
    expect(buildState(store()).workflows).toBeUndefined()
  })
  it('写教学文档的配方随系统提示词静态在场；内置工作流不再注入规程模块', () => {
    const rows = builtinWorkflowRows()
    // Built-in entries carry no promptModule (procedures live entirely in WORKFLOWS_GUIDE; full static refactor, 2026-11)
    for (const r of rows) expect('promptModule' in r).toBe(false)
    // The layout recipe (doc-html) ships with the system prompt — the first document is not a plain-text draft (hit in v0.5.8)
    expect(WORKFLOWS_GUIDE).toContain('Typography hierarchy and basic rules')
    // workflowModules only serves the prompt field of registered workflows; built-in entries are empty now
    const teach = rows.find((r) => r.id === 'teach-node')!
    expect(workflowModules(teach)).toEqual([])
    const withPrompt = workflowModules({ id: 'wf1', name: '课前摸底', prompt: '第一步：摸底' })
    expect(withPrompt.map((m) => m.key)).toEqual(['wf:wf1'])
  })
})


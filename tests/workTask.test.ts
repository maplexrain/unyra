/**
 * Regression tests for the task lifecycle and workflow dispatch.
 *
 * Three things pinned here:
 * 1. Semantics of the task API create/list/add/update/delete/submit (including rejection of
 *    incomplete submissions and force);
 * 2. work.send({ workflow }) builds the template from parameters, and blocks early when there are
 *    unsubmitted tasks;
 * 3. When a work closes with unsubmitted tasks, force wake-up, at most 5 times.
 */
import { describe, expect, it } from 'vitest'
import { createWorkManager, type WorkManagerDeps } from '../src/agent/work/manager'
import { createTaskOps, normalizeWorkTask, taskFromWorkflow } from '../src/agent/work/task'
import { workflowsOfAgent, findWorkflowOfAgent } from '../src/agent/workflow/registry'
import { normalizeAgentSettings } from '../src/agent/settings'
import type { SandboxOptions, SandboxReply, SandboxRequest } from '../src/agent/sandbox/types'
import type { WorkSession, WorkTask } from '../src/agent/types'
import type { WorkflowDefinition } from '../src/agent/workflow/types'
import type { ResolvedProvider } from '../src/ai/client'
import type { ChatMessage, StreamChatOptions, StreamChatResult } from '../src/ai/types'

const provider = { id: 't', label: 'T', baseUrl: 'http://localhost', apiKey: 'k' } as ResolvedProvider

const outline: WorkflowDefinition = {
  id: 'outline',
  name: '大纲生成',
  description: '按文档生成大纲',
  params: [{ name: 'docId', description: '文档 id' }],
  todoList: ['读取 {{docId}}', '为 {{docId}} 写大纲'],
}

function taskSandbox(): SandboxOptions {
  return {
    nodeId: () => null,
    resolveNode: () => ({ ok: false, message: '没有节点' }),
    resolveDoc: () => ({ ok: false, message: '没有文档' }),
    docOps: {} as never,
    nodeOps: {} as never,
    runSandbox: async (req: SandboxRequest): Promise<SandboxReply> => {
      try {
        if (req.body.includes('TASK_CREATE')) {
          return { ok: true, value: await req.callApi('task.create', [{ title: '整理', todos: ['读文档'] }]), ms: 1 }
        }
        if (req.body.includes('TASK_DONE')) {
          return { ok: true, value: await req.callApi('task.update', [{ index: 0, flag: true, comment: '完成' }]), ms: 1 }
        }
        if (req.body.includes('TASK_SUBMIT')) {
          return { ok: true, value: await req.callApi('task.submit', [{}]), ms: 1 }
        }
        return { ok: true, value: null, ms: 1 }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
  } as SandboxOptions
}

interface Hop {
  content: string
  toolCalls?: Array<{ id: string; name: string; arguments: string }>
}

function scriptedStream(routes: Array<{ match: string; hops: Hop[] }>) {
  const requests: ChatMessage[][] = []
  const stream = async (opts: StreamChatOptions): Promise<StreamChatResult> => {
    requests.push(JSON.parse(JSON.stringify(opts.messages)))
    const lastUser = [...opts.messages].reverse().find((m) => m.role === 'user')
    const text = typeof lastUser?.content === 'string' ? lastUser.content : JSON.stringify(lastUser?.content ?? '')
    const route = routes.find((h) => text.includes(h.match))
    if (!route) throw new Error('没有匹配的剧本：' + text.slice(0, 80))
    const hop = route.hops.shift()
    if (!hop) throw new Error('剧本用完了：' + text.slice(0, 80))
    if (hop.content) opts.onDelta?.({ content: hop.content })
    return { content: hop.content, reasoning: '', toolCalls: hop.toolCalls ?? [], finishReason: 'stop' }
  }
  return { requests, stream }
}

function makeManager(stream: WorkManagerDeps['stream'], taskWakeGapMs = 0, pauseRequested?: () => boolean) {
  let works: WorkSession[] = []
  const deliveries: string[] = []
  const manager = createWorkManager({
    roleId: 'tutor',
    roleConversationId: 'c1',
    getWorks: () => works,
    setWorks: (update) => {
      works = update(works)
    },
    buildSystem: () => 'WORK SYSTEM',
    roleMessage: () => null,
    appendOutbound: () => {},
    deliverToRole: (_w, text) => deliveries.push(text),
    stream,
    onEvent: () => {},
    onRunEnd: () => {},
    // Wakes are throttled in production; these cases drive the counter, so keep every wake immediate by default.
    taskWakeGapMs,
    ...(pauseRequested ? { pauseRequested } : {}),
  })
  manager.setTurn({ sandbox: taskSandbox(), provider, model: 'test-model', contextWindow: 100_000 })
  return { manager, works: () => works, deliveries }
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0))

describe('task API', () => {
  it('create/list/add/update/delete/submit 与未提交阻塞', () => {
    let current: WorkTask | undefined
    const ops = createTaskOps(
      () => current,
      (task) => {
        current = task
      },
      () => 'task-1',
    )
    const created = ops.create({ title: '整理', todos: ['读文档', { title: '写大纲', description: '按结构写' }] })
    expect(created.ok).toBe(true)
    expect(current?.todos.map((t) => [t.index, t.title, t.flag])).toEqual([
      [0, '读文档', false],
      [1, '写大纲', false],
    ])
    expect(ops.create({ title: '另一个' })).toMatchObject({ ok: false })
    expect(ops.add({ title: '自检' }).ok).toBe(true)
    expect(ops.delete(1).ok).toBe(true)
    expect(current?.todos.map((t) => [t.index, t.title])).toEqual([
      [0, '读文档'],
      [1, '自检'],
    ])
    const updated = ops.update({ index: 0, flag: true, comment: '核对过' })
    expect(updated).toMatchObject({ ok: true, index: 0, flag: true, progress: '1/2', comment: '核对过' })
    expect(updated).not.toHaveProperty('task')
    expect(ops.list()).toMatchObject({ ok: true, progress: '1/2' })
    const edited = ops.update({ index: 1, title: '写讲义', description: '按结构写' })
    expect(edited).toMatchObject({ ok: true, index: 1, flag: false, title: '写讲义', description: '按结构写', progress: '1/2' })
    expect(edited).not.toHaveProperty('comment')
    expect(edited).not.toHaveProperty('task')
    expect(ops.submit()).toMatchObject({ ok: false, pending: [1], progress: '1/2' })
    const forced = ops.submit({ force: true })
    expect(forced).toMatchObject({ ok: true, status: 'submitted', progress: '1/2', forced: true, pending: [1] })
    expect(forced).not.toHaveProperty('task')
    expect(current?.status).toBe('submitted')
    expect(current?.forced).toBe(true)
    // Creating a new task is allowed after submission
    expect(ops.create({ todos: ['新任务'] }).ok).toBe(true)
    expect(current?.todos.map((t) => t.title)).toEqual(['新任务'])
    expect(ops.list()).toMatchObject({ ok: true, progress: '0/1' })
  })

  it('list 的 todo 清单只在顶层给一份，task 里不再镜像', () => {
    let current: WorkTask | undefined
    const ops = createTaskOps(
      () => current,
      (task) => {
        current = task
      },
      () => 'task-list',
    )
    ops.create({ title: '整理', todos: ['读文档', '写大纲'] })
    const listed = ops.list()
    expect(listed.todos.map((t) => t.title)).toEqual(['读文档', '写大纲'])
    expect(listed.progress).toBe('0/2')
    // Repeating the same list twice wastes context for nothing: the task body no longer carries todos
    expect(listed.task).not.toBeNull()
    expect(listed.task && 'todos' in listed.task).toBe(false)
  })

  it('工作流模板按参数拼接，缺参数直接失败', () => {
    const built = taskFromWorkflow(outline, { docId: 'doc-9' }, 'wf-task')
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(built.task.workflowId).toBe('outline')
    expect(built.task.todos.map((t) => t.title)).toEqual(['读取 doc-9', '为 doc-9 写大纲'])
    expect(built.task.paramSources).toEqual({ docId: 'explicit' })
    expect(taskFromWorkflow(outline, {}, 'wf-task')).toMatchObject({ ok: false })
  })

  it('optional 参数缺省落 null，并标明来源是 default', () => {
    const def: WorkflowDefinition = {
      id: 'optional',
      name: '可选参数',
      description: '',
      params: [{ name: 'parentId', description: '父节点；null = 不指定', optional: true }],
      todoList: ['parentId={{parentId}}'],
    }
    const built = taskFromWorkflow(def, {}, 't')
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(built.task.params).toEqual({ parentId: null })
    expect(built.task.paramSources).toEqual({ parentId: 'default' })
    expect(built.task.todos[0]?.title).toBe('parentId=null')

    const explicit = taskFromWorkflow(def, { parentId: 'p1' }, 't2')
    expect(explicit.ok).toBe(true)
    if (!explicit.ok) return
    expect(explicit.task.paramSources).toEqual({ parentId: 'explicit' })
  })

  it('载入归一化只保留合法 todo 并重排 index', () => {
    const task = normalizeWorkTask({
      id: 't1',
      title: '整理',
      status: 'open',
      todos: [
        { index: 9, title: 'A', flag: true },
        { index: 7, title: '', flag: false },
        { index: 3, title: 'B', flag: false, description: 42 },
      ],
      forceWakes: 7.2,
    })
    expect(task?.todos.map((t) => [t.index, t.title, t.flag])).toEqual([
      [0, 'A', true],
      [1, 'B', false],
    ])
    expect(task?.forceWakes).toBe(7)
  })
})

describe('workflow 注册表', () => {
  it('按 agent 隔离，profile 自定义只进自己', () => {
    const s = normalizeAgentSettings({})
    expect(workflowsOfAgent(s, 'tutor').some((w) => w.id === 'learning-path')).toBe(true)
    expect(workflowsOfAgent(s, 'examiner').some((w) => w.id === 'learning-path')).toBe(false)
    const custom: WorkflowDefinition = {
      id: 'tutor-only',
      name: '导师专属',
      description: '',
      params: [],
      todoList: ['只做一步'],
    }
    const customSettings = normalizeAgentSettings({ profiles: { tutor: { workflowDefs: [custom] } } })
    expect(workflowsOfAgent(customSettings, 'tutor').some((w) => w.id === 'tutor-only')).toBe(true)
    expect(findWorkflowOfAgent(customSettings, 'examiner', 'tutor-only')).toBeNull()
    expect(findWorkflowOfAgent(s, 'tutor', 'learning-path')?.todoList.length).toBeGreaterThan(0)
  })

  it('导师的学习路线规划带使用前提、默认参数与 6 条精简 todo', () => {
    const s = normalizeAgentSettings({})
    const def = findWorkflowOfAgent(s, 'tutor', 'learning-path')!
    expect(def.name).toBe('Learning path planning')
    expect(def.description).toContain('concrete knowledge point')
    expect(def.description).toContain('want to study systematically')
    expect(def.description).toContain('single-question Q&A')
    expect(def.params).toHaveLength(4)
    expect(def.params[0]).toEqual({ name: 'topic', description: expect.stringContaining('concrete knowledge point') })
    expect(def.params.find((p) => p.name === 'language')).toMatchObject({ defaultFrom: 'profile.language' })
    expect(def.params.find((p) => p.name === 'dailyMinutes')).toMatchObject({ default: 30 })
    expect(def.todoList).toHaveLength(6)
    expect(def.todoList[0]).toContain('Single load')
    expect(def.todoList[1]).toContain('assessment, dedupe and research')
    expect(def.todoList[2]).toContain('Write the path in one pass')
    expect(def.todoList[3]).toContain('Attach cited source nodes under the path document')
    expect(def.todoList[4]).toContain('Lightweight verification and fixes')
    expect(def.todoList[5]).toContain('Close and deliver')

    const built = taskFromWorkflow(def, { topic: '英语语法' }, 'task-1')
    expect(built.ok).toBe(true)
    if (!built.ok) throw new Error(built.error)
    expect(built.task.params).toMatchObject({
      topic: '英语语法',
      language: 'Chinese (zh-CN)',
      dailyMinutes: 30,
    })
    expect(built.task.params).not.toHaveProperty('deliverableScope')
    expect(built.task.todos[2]?.title).toContain('unyra:learn')

    const customized = taskFromWorkflow(def, { topic: '英语语法', dailyMinutes: 45 }, 'task-2')
    expect(customized.ok).toBe(true)
    if (!customized.ok) throw new Error(customized.error)
    expect(customized.task.params?.dailyMinutes).toBe(45)
  })
})

describe('work.send workflow（已随 skill 化移除）', () => {
  it('只带旧 workflow 字段返回 WORK_SEND_EMPTY，不落 task 也不启动新轮', async () => {
    const { manager, works } = makeManager(scriptedStream([]).stream)
    const created = manager.api.create({ name: '大纲' }) as { id?: string }
    const res = (await manager.api.send({
      id: created.id!,
      workflow: { id: 'outline', params: { docId: 'doc-1' } },
    } as never)) as { ok: boolean; code?: string; error?: string }
    expect(res).toMatchObject({ ok: false, code: 'WORK_SEND_EMPTY' })
    expect(res.error).toContain('refMessageIds')
    expect(works()[0]?.task).toBeUndefined()
  })

  it('引用消息找不到时回 WORK_REF_NOT_FOUND，不冒充「空派活」', async () => {
    const { manager } = makeManager(scriptedStream([]).stream)
    const created = manager.api.create({ name: '大纲' }) as { id?: string }
    const res = (await manager.api.send({ id: created.id!, refMessageIds: ['m-missing'] })) as {
      ok: boolean
      code?: string
      error?: string
    }
    // A dangling reference and "nothing given at all" are different things: the old code WORK_SEND_EMPTY made the role retry repeatedly to supply a body
    expect(res.ok).toBe(false)
    expect(res.code).toBe('WORK_REF_NOT_FOUND')
    expect(res.error).toContain('not found in the current role session')
  })
})

describe('browser takeover pauses the work loop', () => {
  it('接管请求出现后，持有浏览器的 work 在下一跳前暂停，不再继续请求模型', async () => {
    let parked = false
    const scripted = scriptedStream([
      {
        match: '开始任务',
        hops: [
          {
            content: '',
            toolCalls: [
              { id: 't1', name: 'execute', arguments: JSON.stringify({ description: '读取页面', body: '1+1' }) },
            ],
          },
          { content: '接管期间不该再跑这一跳' },
        ],
      },
    ])
    const stream: WorkManagerDeps['stream'] = async (opts) => {
      const result = await scripted.stream(opts)
      // The person clicks Take control while this hop is being processed.
      parked = true
      return result
    }
    const { manager, works } = makeManager(stream, 0, () => parked)
    const created = manager.api.create({ name: '浏览器任务' }) as { id?: string }
    const sent = await manager.api.send({ id: created.id!, text: '开始任务' })
    expect(sent.ok).toBe(true)
    for (let i = 0; i < 20 && works()[0]?.status === 'running'; i++) {
      await new Promise((r) => setTimeout(r, 10))
    }
    expect(scripted.requests).toHaveLength(1)
    expect(works()[0]?.status).toBe('paused')
  })
})

describe('未提交 task 强制唤醒', () => {
  it('每次提前收口唤醒一次，第五次后停止并上报', async () => {
    const { requests, stream } = scriptedStream([
      {
        match: '开始任务',
        hops: [
          {
            content: '',
            toolCalls: [
              { id: 't1', name: 'execute', arguments: JSON.stringify({ description: '建任务', body: 'TASK_CREATE' }) },
            ],
          },
          { content: '还没做完' },
        ],
      },
      { match: 'forced wake-up', hops: Array.from({ length: 5 }, () => ({ content: '还没做完' })) },
    ])
    const { manager, works, deliveries } = makeManager(stream)
    const created = manager.api.create({ name: '唤醒' }) as { id?: string }
    const sent = await manager.api.send({ id: created.id!, text: '开始任务' })
    expect(sent.ok).toBe(true)
    await new Promise((r) => setTimeout(r, 120))
    await tick()
    expect(requests).toHaveLength(7)
    expect(works()[0]?.task?.forceWakes).toBe(5)
    expect(works()[0]?.status).toBe('error')
    expect(deliveries.some((text) => text.includes('forced wake-ups'))).toBe(true)
  })

  it('两次唤醒之间留出间隔，不在同一次收口后连续烧 turn', async () => {
    const { requests, stream } = scriptedStream([
      {
        match: '开始任务',
        hops: [
          {
            content: '',
            toolCalls: [
              { id: 't1', name: 'execute', arguments: JSON.stringify({ description: '建任务', body: 'TASK_CREATE' }) },
            ],
          },
          { content: '还没做完' },
        ],
      },
      { match: 'forced wake-up', hops: [{ content: '还没做完' }] },
    ])
    // 60s gap: the first wake is immediate (no previous wake), the second one has to wait.
    const { manager, works } = makeManager(stream, 60_000)
    const created = manager.api.create({ name: '节流' }) as { id?: string }
    await manager.api.send({ id: created.id!, text: '开始任务' })
    await new Promise((r) => setTimeout(r, 150))
    await tick()
    expect(works()[0]?.task?.forceWakes).toBe(1)
    expect(works()[0]?.task?.lastWakeAt).toBeTypeOf('number')
    // The reminder is queued for later, not appended again now: no extra request, no abnormal close.
    expect(requests).toHaveLength(3)
    expect(works()[0]?.status).not.toBe('error')
    manager.abortAll()
  })
})

describe('角色内置工作流', () => {
  it('导师有单篇教学文档与学习路线，教学文档不展开章节', () => {
    const s = normalizeAgentSettings({})
    // The research-and-fix concrete workflows are also under the tutor (merged 2026-12-04)
    expect(workflowsOfAgent(s, 'tutor').map((w) => w.id)).toEqual([
      'learning-path',
      'teach-doc',
      'import-materials',
      'images-to-pdf',
      'research',
      'fix-render',
    ])
    const def = findWorkflowOfAgent(s, 'tutor', 'teach-doc')!
    expect(def.name).toBe('Generate teaching document')
    expect(def.params.find((p) => p.name === 'topic')).toBeTruthy()
    expect(def.params.find((p) => p.name === 'docId')).toMatchObject({ optional: true })
    expect(def.todoList).toHaveLength(6)
    expect(def.todoList[3]).toContain('Attach cited source nodes under this teaching document')
    expect(def.todoList.join('')).toContain('no chapter nodes')
    expect(def.todoList.join('')).toContain('data.teaching')
    expect(def.todoList.join('')).toContain('api.relayLocate + dedupe + research')
    expect(def.todoList.join('')).toContain('BEFORE writing run api.node.search')

    const built = taskFromWorkflow(def, { topic: '导数' }, 'task-tutor')
    expect(built.ok).toBe(true)
    if (!built.ok) throw new Error(built.error)
    expect(built.task.params?.topic).toBe('导数')
    expect(built.task.todos).toHaveLength(6)
  })

  it('导师有“导入学习资料”：复制到 files 文件区，再按目录建文档与文件引用节点', () => {
    const s = normalizeAgentSettings({})
    const def = findWorkflowOfAgent(s, 'tutor', 'import-materials')!
    expect(def.name).toBe('Import study materials')
    expect(def.params.find((p) => p.name === 'source')).toBeTruthy()
    expect(def.params.find((p) => p.name === 'keepStructure')).toMatchObject({ default: 'yes' })
    const todos = def.todoList.join('')
    expect(todos).toContain('files.copy')
    expect(todos).toContain('@files/imports/')
    expect(todos).toContain('data.fileKind="local"')
    expect(todos).toContain('Every chapter is a doc subdocument')
    expect(todos).toContain('files.imagesToPdf')
    expect(todos).toContain('logical material count')
    expect(todos).toContain('never create one file node per image')
    // After parameter substitution it is still a directly dispatchable instruction, with no template placeholders left
    const built = taskFromWorkflow(def, { source: 'E:\\资料\\线代' }, 'task-import')
    expect(built.ok).toBe(true)
    if (!built.ok) throw new Error(built.error)
    expect(JSON.stringify(built.task.todos)).toContain('E:\\\\资料\\\\线代')
  })

  it('导师有“图片转 PDF”：一组图只建一个 PDF 文件节点', () => {
    const s = normalizeAgentSettings({})
    const def = findWorkflowOfAgent(s, 'tutor', 'images-to-pdf')!
    expect(def.name).toBe('Images to PDF')
    expect(def.params.find((p) => p.name === 'images')).toBeTruthy()
    expect(def.params.find((p) => p.name === 'title')).toMatchObject({ default: 'Image material' })
    const todos = def.todoList.join('')
    expect(todos).toContain('files.imagesToPdf')
    expect(todos).toContain('Create only one file node')
    expect(todos).toContain('Never')
    expect(todos).toContain('create one file node per original image')

    const built = taskFromWorkflow(
      def,
      { images: 'E:\\资料\\p1.png\nE:\\资料\\p2.png', title: '第一章' },
      'task-images-pdf',
    )
    expect(built.ok).toBe(true)
    if (!built.ok) throw new Error(built.error)
    expect(built.task.todos).toHaveLength(4)
    expect(JSON.stringify(built.task.todos)).toContain('p1.png')
    expect(JSON.stringify(built.task.todos)).toContain('第一章')
  })

  it('设计龟有视频课堂与超级文档，课堂包含契约、体检与导演脚本', () => {
    const s = normalizeAgentSettings({})
    expect(workflowsOfAgent(s, 'designer').map((w) => w.id)).toEqual(['classroom', 'superdoc', 'file-content'])
    const classroom = findWorkflowOfAgent(s, 'designer', 'classroom')!
    expect(classroom.name).toBe('Generate classroom')
    expect(classroom.todoList.join('')).toContain('classroom.schema()')
    expect(classroom.todoList.join('')).toContain('classroom.check')
    expect(classroom.todoList.join('')).toContain('each scene has only 1 focus')

    const superdoc = findWorkflowOfAgent(s, 'designer', 'superdoc')!
    expect(superdoc.name).toBe('Generate super document')
    expect(superdoc.todoList.join('')).toContain('120000')
    expect(superdoc.todoList.join('')).toContain('method.create')
  })

  it('做题龟有出卷与阅卷，阅卷必须锁 attemptId', () => {
    const s = normalizeAgentSettings({})
    expect(workflowsOfAgent(s, 'examiner').map((w) => w.id)).toEqual(['exam-paper', 'exam-grade', 'file-content'])
    const paper = findWorkflowOfAgent(s, 'examiner', 'exam-paper')!
    expect(paper.params.find((p) => p.name === 'count')).toMatchObject({ default: 10 })
    expect(paper.params.find((p) => p.name === 'minutes')).toMatchObject({ default: 'auto' })
    expect(paper.todoList.join('')).toContain('Write the paper in one pass')
    expect(paper.todoList.join('')).toContain('actual question count')

    const grade = findWorkflowOfAgent(s, 'examiner', 'exam-grade')!
    expect(grade.name).toBe('Grade exam')
    expect(grade.params[0]).toMatchObject({ name: 'attemptId' })
    expect(grade.description).toContain('never drifts to the latest attempt')
    expect(grade.todoList.join('')).toContain('exam.grade')
    expect(grade.todoList.join('')).toContain('exam.explain')
  })

  it('文件内容生成是设计龟/做题龟共用的泛化工作流：查规范 → 生成 → 校验 → 交付', () => {
    const s = normalizeAgentSettings({})
    for (const role of ['designer', 'examiner']) {
      const def = findWorkflowOfAgent(s, role, 'file-content')!
      expect(def.name).toBe('Generate file content')
      expect(def.params.map((p) => p.name)).toEqual(['spec', 'node', 'url', 'doc'])
      const todos = def.todoList.join('\n')
      expect(todos).toContain('content-generation/references/{{spec}}.md')
      expect(todos).not.toContain('api.fileSpec')
      expect(todos).toContain('validation')
      expect(todos).toContain('api.host.send')
      expect(todos).toContain('task.submit')
      const built = taskFromWorkflow(
        def,
        { spec: 'exam', node: 'n1', url: '@files/a.exam.xml', doc: 'none' },
        'task-file',
      )
      expect(built.ok).toBe(true)
      if (!built.ok) throw new Error(built.error)
      expect(JSON.stringify(built.task.todos)).toContain('references/exam.md')
      expect(JSON.stringify(built.task.todos)).toContain('node.get(n1)')
      expect(JSON.stringify(built.task.todos)).not.toContain('{{')
    }
  })
})

describe('task 完成后不再唤醒', () => {
  it('task.create → update → submit 后正常收口', async () => {
    const { requests, stream } = scriptedStream([
      {
        match: '做个清单',
        hops: [
          {
            content: '',
            toolCalls: [
              { id: 't1', name: 'execute', arguments: JSON.stringify({ description: '建任务', body: 'TASK_CREATE' }) },
            ],
          },
          {
            content: '',
            toolCalls: [
              { id: 't2', name: 'execute', arguments: JSON.stringify({ description: '完成第一项', body: 'TASK_DONE' }) },
            ],
          },
          {
            content: '',
            toolCalls: [
              { id: 't3', name: 'execute', arguments: JSON.stringify({ description: '提交', body: 'TASK_SUBMIT' }) },
            ],
          },
          { content: '任务完成' },
        ],
      },
    ])
    const { manager, works } = makeManager(stream)
    const created = manager.api.create({ name: '清单' }) as { id?: string }
    manager.api.send({ id: created.id!, text: '做个清单' })
    await new Promise((r) => setTimeout(r, 80))
    await tick()
    expect(requests).toHaveLength(4)
    expect(works()[0]?.task?.status).toBe('submitted')
    expect(works()[0]?.task?.todos[0]?.flag).toBe(true)
    expect(works()[0]?.status).toBe('idle')
  })
})



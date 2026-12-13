/**
 * work 的 task（任务清单）纯数据逻辑。
 *
 * task 属于某个 WorkSession，而不是 role：role 只通过 `work.send({ workflow })`
 * 从外部投递，work 自己通过 `api.task.*` 建 / 改 / 提交。`flag` 是 todo 的完成标记
 * （true = 已完成），`comment` 是给 todo 的备注。index 从 0 开始、删除后自动重排。
 */
import type { TodoItem, WorkTask, WorkTaskStatus } from '../types'
import {
  normalizeWorkflowParams,
  renderWorkflowTemplate,
  type WorkflowDefinition,
  type WorkflowParams,
  type WorkflowParamSource,
} from '../workflow/types'

export interface TaskTodoInput {
  title: string
  description?: string
  flag?: boolean
  comment?: string
}

export interface TaskCreateInput {
  title?: string
  description?: string
  /** 初始 todo；字符串等价于 { title } */
  todos?: Array<TaskTodoInput | string>
  /** `todos` 的兼容别名 */
  todoList?: Array<TaskTodoInput | string>
}

export interface TaskUpdateInput {
  index: number
  title?: string
  description?: string
  flag?: boolean
  comment?: string
}

export interface TaskSubmitInput {
  /** 未全部完成时也提交 */
  force?: boolean
}

export interface TaskMutationResult {
  ok: boolean
  task?: WorkTask
  todo?: TodoItem
  error?: string
  /** submit 失败时：尚未完成的 index */
  pending?: number[]
}

export interface TaskTodoBrief {
  index: number
  title: string
  /** 原标题被截断时给全文；没截断就没有这个字段 */
  detail?: string
  description: string
  flag: boolean
  comment: string
}

export interface TaskListResult {
  ok: true
  task: (Omit<WorkTask, 'todos'> & { todos: TaskTodoBrief[] }) | null
  todos: TaskTodoBrief[]
}

function briefText(text: string, max: number): { text: string; truncated: boolean } {
  const clean = text.trim()
  return clean.length > max
    ? { text: clean.slice(0, max) + '…', truncated: true }
    : { text: clean, truncated: false }
}

function briefTodo(todo: TodoItem): TaskTodoBrief {
  const title = briefText(todo.title, 60)
  return {
    index: todo.index,
    title: title.text,
    ...(title.truncated ? { detail: todo.title } : {}),
    description: briefText(todo.description, 200).text,
    flag: todo.flag,
    comment: briefText(todo.comment, 200).text,
  }
}

export interface TaskOps {
  create(input?: TaskCreateInput): TaskMutationResult
  list(): TaskListResult
  add(input: TaskTodoInput | string): TaskMutationResult
  delete(index: number): TaskMutationResult
  update(input: TaskUpdateInput): TaskMutationResult
  submit(input?: TaskSubmitInput): TaskMutationResult
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function todoInput(raw: TaskTodoInput | string): TaskTodoInput | null {
  if (typeof raw === 'string') {
    const title = raw.trim()
    return title ? { title } : null
  }
  if (!raw || typeof raw !== 'object') return null
  const title = textOf(raw.title)
  if (!title) return null
  return raw
}

function toTodo(input: TaskTodoInput, index: number): TodoItem {
  return {
    index,
    title: input.title.trim(),
    description: textOf(input.description),
    flag: input.flag === true,
    comment: textOf(input.comment),
  }
}

function reindex(todos: TodoItem[]): TodoItem[] {
  return todos.map((todo, index) => ({ ...todo, index }))
}

/** 把 workflow 的 `todoList` 模板 + 参数拼成一个待执行 task。 */
export function taskFromWorkflow(
  def: WorkflowDefinition,
  rawParams: WorkflowParams | undefined,
  id: string,
  now = Date.now(),
): { ok: true; task: WorkTask } | { ok: false; error: string } {
  const checked = normalizeWorkflowParams(def, rawParams)
  if (!checked.ok) return checked
  const paramSources: Record<string, WorkflowParamSource> = {}
  for (const param of def.params) {
    const given = rawParams?.[param.name]
    paramSources[param.name] = given !== undefined && given !== null && String(given).trim() !== '' ? 'explicit' : 'default'
  }
  const todos: TodoItem[] = []
  for (const template of def.todoList) {
    const rendered = renderWorkflowTemplate(template, checked.params)
    if (!rendered.ok) return rendered
    todos.push({
      index: todos.length,
      title: rendered.text,
      description: '',
      flag: false,
      comment: '',
    })
  }
  return {
    ok: true,
    task: {
      id,
      title: def.name,
      description: def.description,
      status: 'open',
      todos,
      createdAt: now,
      source: 'workflow',
      workflowId: def.id,
      params: checked.params,
      paramSources,
      forceWakes: 0,
    },
  }
}

/** 当前 task 是否还卡着 work（未提交）。 */
export function taskIsOpen(task: WorkTask | undefined | null): boolean {
  return !!task && task.status === 'open'
}

export function openTaskTodoCount(task: WorkTask): number {
  return task.todos.filter((todo) => !todo.flag).length
}

/** 载入归一化：字段不完整就整条丢弃，不把半截 task 当成阻塞条件。 */
export function normalizeWorkTask(raw: unknown): WorkTask | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Partial<WorkTask>
  if (typeof r.id !== 'string' || !r.id) return undefined
  if (r.status !== 'open' && r.status !== 'submitted') return undefined
  const todos: TodoItem[] = []
  if (Array.isArray(r.todos)) {
    for (const item of r.todos) {
      if (!item || typeof item !== 'object') continue
      const todo = item as Partial<TodoItem>
      const title = typeof todo.title === 'string' ? todo.title.trim() : ''
      if (!title) continue
      todos.push({
        index: todos.length,
        title,
        description: typeof todo.description === 'string' ? todo.description : '',
        flag: todo.flag === true,
        comment: typeof todo.comment === 'string' ? todo.comment : '',
      })
    }
  }
  const source: WorkTask['source'] =
    r.source === 'workflow' || r.source === 'external' || r.source === 'agent' ? r.source : 'agent'
  const params: WorkflowParams = {}
  if (r.params && typeof r.params === 'object') {
    for (const [key, value] of Object.entries(r.params)) {
      if (typeof value === 'string' || typeof value === 'number' || value === null) params[key] = value
    }
  }
  const paramSources: Record<string, WorkflowParamSource> = {}
  if (r.paramSources && typeof r.paramSources === 'object') {
    for (const [key, value] of Object.entries(r.paramSources)) {
      if (value === 'explicit' || value === 'default') paramSources[key] = value
    }
  }
  return {
    id: r.id,
    title: typeof r.title === 'string' && r.title.trim() ? r.title.trim() : '任务',
    description: typeof r.description === 'string' ? r.description : '',
    status: r.status,
    todos,
    createdAt: typeof r.createdAt === 'number' ? r.createdAt : Date.now(),
    source,
    ...(typeof r.workflowId === 'string' && r.workflowId ? { workflowId: r.workflowId } : {}),
    ...(Object.keys(params).length ? { params } : {}),
    ...(Object.keys(paramSources).length ? { paramSources } : {}),
    forceWakes: typeof r.forceWakes === 'number' && Number.isFinite(r.forceWakes) ? Math.max(0, Math.floor(r.forceWakes)) : 0,
    ...(typeof r.submittedAt === 'number' ? { submittedAt: r.submittedAt } : {}),
    ...(r.forced === true ? { forced: true } : {}),
  }
}

export function createTaskOps(
  getTask: () => WorkTask | undefined,
  setTask: (task: WorkTask) => void,
  makeId: () => string,
): TaskOps {
  const open = (): WorkTask | null => {
    const task = getTask()
    return task && task.status === 'open' ? task : null
  }

  const noOpen = (): TaskMutationResult => ({
    ok: false,
    error: '当前没有未提交的 task；先 task.create 建一个，或等新任务下发。',
  })

  return {
    create: (input) => {
      const existing = getTask()
      if (existing && existing.status === 'open') {
        return { ok: false, error: '当前还有未提交的 task「' + existing.title + '」；先 task.submit 提交它。' }
      }
      const body = input ?? {}
      const rawTodos = body.todos ?? body.todoList ?? []
      const todos: TodoItem[] = []
      for (const raw of rawTodos) {
        const parsed = todoInput(raw)
        if (!parsed) continue
        todos.push(toTodo(parsed, todos.length))
      }
      const task: WorkTask = {
        id: makeId(),
        title: textOf(body.title) || '任务',
        description: textOf(body.description),
        status: 'open',
        todos,
        createdAt: Date.now(),
        source: 'agent',
        forceWakes: 0,
      }
      setTask(task)
      return { ok: true, task }
    },

    list: () => {
      const task = getTask() ?? null
      if (!task) return { ok: true, task: null, todos: [] }
      const todos = task.todos.map(briefTodo)
      return {
        ok: true,
        task: {
          ...task,
          title: briefText(task.title, 80).text,
          description: briefText(task.description, 300).text,
          todos,
        },
        todos,
      }
    },

    add: (input) => {
      const task = open()
      if (!task) return noOpen()
      const parsed = todoInput(input)
      if (!parsed) return { ok: false, error: 'task.add 需要 title 非空的 todo' }
      const todo = toTodo(parsed, task.todos.length)
      const next = { ...task, todos: [...task.todos, todo] }
      setTask(next)
      return { ok: true, task: next, todo }
    },

    delete: (index) => {
      const task = open()
      if (!task) return noOpen()
      if (!Number.isInteger(index) || index < 0 || index >= task.todos.length) {
        return { ok: false, error: 'task.delete 的 index 越界：' + String(index) }
      }
      const next = { ...task, todos: reindex(task.todos.filter((_, i) => i !== index)) }
      setTask(next)
      return { ok: true, task: next }
    },

    update: (input) => {
      const task = open()
      if (!task) return noOpen()
      const index = input.index
      if (!Number.isInteger(index) || index < 0 || index >= task.todos.length) {
        return { ok: false, error: 'task.update 的 index 越界：' + String(index) }
      }
      const current = task.todos[index]!
      const nextTodo: TodoItem = {
        ...current,
        ...(typeof input.title === 'string' && input.title.trim() ? { title: input.title.trim() } : {}),
        ...(typeof input.description === 'string' ? { description: input.description.trim() } : {}),
        ...(typeof input.comment === 'string' ? { comment: input.comment.trim() } : {}),
        ...(typeof input.flag === 'boolean' ? { flag: input.flag } : {}),
      }
      const todos = task.todos.map((todo, i) => (i === index ? nextTodo : todo))
      const next = { ...task, todos }
      setTask(next)
      return { ok: true, task: next, todo: nextTodo }
    },

    submit: (input) => {
      const task = getTask()
      if (!task) return { ok: false, error: '当前没有 task 可提交。' }
      if (task.status === 'submitted') return { ok: true, task }
      const pending = task.todos.filter((todo) => !todo.flag).map((todo) => todo.index)
      if (pending.length && input?.force !== true) {
        return {
          ok: false,
          error: '还有 ' + pending.length + ' 个 todo 未完成；完成它们，或 task.submit({ force: true }) 强制提交。',
          task,
          pending,
        }
      }
      const next: WorkTask = {
        ...task,
        status: 'submitted',
        submittedAt: Date.now(),
        ...(pending.length ? { forced: true } : {}),
      }
      setTask(next)
      return { ok: true, task: next }
    },
  }
}

/** 工作流任务投递时附在 user 消息里的清单快照（模型第一跳就能看到，不必先猜再 list）。 */
export function taskBriefOf(task: WorkTask): string {
  const lines = [
    '【当前 task】' + task.title + (task.description ? '：' + task.description : ''),
    ...task.todos.map((todo) => '#' + todo.index + (todo.flag ? ' [x] ' : ' [ ] ') + todo.title),
    '全部 todo 完成后调用 api.task.submit()。',
  ]
  return lines.join('\n')
}

/** 给强制唤醒用的提醒正文。 */
export function taskWakeReminder(task: WorkTask, attempt: number, max: number): string {
  const pending = task.todos.filter((todo) => !todo.flag)
  return [
    '【系统提醒】当前 task「' + task.title + '」还没有提交（强制唤醒 ' + attempt + '/' + max + '）。',
    pending.length
      ? '未完成 todo：' + pending.map((todo) => '#' + todo.index + ' ' + todo.title).join('；')
      : 'todo 已全部完成，请立即调用 api.task.submit()。',
    '不要把未提交的 task 当作已交付；继续处理，完成全部 todo 后提交。',
  ].join('\n')
}

export type TaskStatus = WorkTaskStatus

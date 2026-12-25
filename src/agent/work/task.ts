/**
 * Pure data logic for work's task (to-do list).
 *
 * A task belongs to a WorkSession, not the role: the role dispatches skills via
 * `work.send({ id, text: "skill=<id> …" })`; work itself creates / edits / submits via `api.task.*`
 * (using the skill's Dispatch contract todoList when one exists).
 * `flag` is the todo's completion mark (true = done); `comment` is a note on the todo.
 * Index starts at 0 and is resequenced automatically after deletion.
 */
import type { TodoItem, WorkTask, WorkTaskStatus } from '../types'
import { getLocale } from '../../i18n'
import {
  normalizeWorkflowParams,
  renderWorkflowTemplate,
  type WorkflowDefaultContext,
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
  /** Initial todos; a string is equivalent to { title } */
  todos?: Array<TaskTodoInput | string>
  /** Compatibility alias for `todos` */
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
  /** Submit even when not all completed */
  force?: boolean
}

export interface TaskMutationResult {
  ok: boolean
  /** create / add / delete need full task initialization; update / submit no longer return the full set */
  task?: WorkTask
  /** add returns the newly added todo */
  todo?: TodoItem
  /** update: index and result of this change; only changed fields are returned, the whole task is not resent */
  index?: number
  flag?: boolean
  title?: string
  description?: string
  comment?: string
  /** Progress, shaped like "3/5"; update / submit / list all carry it */
  progress?: string
  status?: WorkTask['status']
  submittedAt?: number
  forced?: boolean
  error?: string
  /** On submit failure: indexes not yet completed */
  pending?: number[]
  /** On successful submit: trailing delivery todo(s) auto-closed for the final delivery step */
  autoCompleted?: number[]
}

/** Compute done/total once, so the model need not count again in the receipt */
function progressOf(task: WorkTask): string {
  const done = task.todos.reduce((n, todo) => n + (todo.flag ? 1 : 0), 0)
  return done + '/' + task.todos.length
}

export interface TaskTodoBrief {
  index: number
  title: string
  /** Full text when the original title was truncated; this field is absent when not truncated */
  detail?: string
  description: string
  flag: boolean
  comment: string
}

export interface TaskListResult {
  ok: true
  /**
   * Task body (excluding todos: the list is given once at the top level).
   * Previously task.todos and the top-level todos were the same mirror, wasting twice the
   * context in receipts.
   */
  task: Omit<WorkTask, 'todos'> | null
  todos: TaskTodoBrief[]
  /** Progress, shaped like "3/5"; "0/0" when there is no task */
  progress: string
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

/** Assemble the workflow's `todoList` template + parameters into one executable task. */
export function taskFromWorkflow(
  def: WorkflowDefinition,
  rawParams: WorkflowParams | undefined,
  id: string,
  now = Date.now(),
  defaultCtx?: WorkflowDefaultContext,
): { ok: true; task: WorkTask } | { ok: false; error: string } {
  const fallbackCtx: WorkflowDefaultContext = defaultCtx ?? {
    profileLanguage: getLocale() === 'zh' ? 'Chinese (zh-CN)' : 'English',
  }
  const checked = normalizeWorkflowParams(def, rawParams, fallbackCtx)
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

/** Whether the current task still blocks work (not submitted). */
export function taskIsOpen(task: WorkTask | undefined | null): boolean {
  return !!task && task.status === 'open'
}

export function openTaskTodoCount(task: WorkTask): number {
  return task.todos.filter((todo) => !todo.flag).length
}

/** Load normalization: an incomplete field drops the whole entry; a half task is not treated as a blocking condition. */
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
    title: typeof r.title === 'string' && r.title.trim() ? r.title.trim() : 'Task',
    description: typeof r.description === 'string' ? r.description : '',
    status: r.status,
    todos,
    createdAt: typeof r.createdAt === 'number' ? r.createdAt : Date.now(),
    source,
    ...(typeof r.workflowId === 'string' && r.workflowId ? { workflowId: r.workflowId } : {}),
    ...(Object.keys(params).length ? { params } : {}),
    ...(Object.keys(paramSources).length ? { paramSources } : {}),
    forceWakes: typeof r.forceWakes === 'number' && Number.isFinite(r.forceWakes) ? Math.max(0, Math.floor(r.forceWakes)) : 0,
    ...(typeof r.lastWakeAt === 'number' && Number.isFinite(r.lastWakeAt) ? { lastWakeAt: r.lastWakeAt } : {}),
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

  const noOpen = (): TaskMutationResult => {
    const task = getTask()
    if (task && task.status === 'submitted') {
      return {
        ok: false,
        status: 'submitted',
        progress: progressOf(task),
        error:
          'Task "' +
          task.title +
          '" is already submitted (closed' +
          (task.forced ? ' automatically on delivery' : '') +
          '); todos can no longer be edited. Call task.list() to see the final state, or task.create for a new task.',
      }
    }
    return { ok: false, error: 'No open task right now; call task.create first, or wait for a new task to be assigned.' }
  }

  return {
    create: (input) => {
      const existing = getTask()
      if (existing && existing.status === 'open') {
        return { ok: false, error: 'There is still an unsubmitted task "' + existing.title + '"; call task.submit first.' }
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
        title: textOf(body.title) || 'Task',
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
      if (!task) return { ok: true, task: null, todos: [], progress: '0/0' }
      const todos = task.todos.map(briefTodo)
      /* The top-level todos are already the list itself; carrying another copy in the task is pure duplication: delete it, saving half the context */
      const rest: Omit<WorkTask, 'todos'> = { ...task }
      delete (rest as { todos?: unknown }).todos
      return {
        ok: true,
        task: {
          ...rest,
          title: briefText(task.title, 80).text,
          description: briefText(task.description, 300).text,
        },
        todos,
        progress: progressOf(task),
      }
    },

    add: (input) => {
      const task = open()
      if (!task) return noOpen()
      const parsed = todoInput(input)
      if (!parsed) return { ok: false, error: 'task.add needs a todo with a non-empty title' }
      const todo = toTodo(parsed, task.todos.length)
      const next = { ...task, todos: [...task.todos, todo] }
      setTask(next)
      return { ok: true, task: next, todo }
    },

    delete: (index) => {
      const task = open()
      if (!task) return noOpen()
      if (!Number.isInteger(index) || index < 0 || index >= task.todos.length) {
        return { ok: false, error: 'task.delete index out of range: ' + String(index) }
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
        return { ok: false, error: 'task.update index out of range: ' + String(index) }
      }
      const current = task.todos[index]!
      const nextTitle =
        typeof input.title === 'string' && input.title.trim() ? input.title.trim() : current.title
      const nextDescription =
        typeof input.description === 'string' ? input.description.trim() : current.description
      const nextComment = typeof input.comment === 'string' ? input.comment.trim() : current.comment
      const nextFlag = typeof input.flag === 'boolean' ? input.flag : current.flag
      const nextTodo: TodoItem = {
        ...current,
        title: nextTitle,
        description: nextDescription,
        comment: nextComment,
        flag: nextFlag,
      }
      const todos = task.todos.map((todo, i) => (i === index ? nextTodo : todo))
      const next = { ...task, todos }
      setTask(next)
      return {
        ok: true,
        index,
        flag: nextTodo.flag,
        progress: progressOf(next),
        ...(nextTitle !== current.title ? { title: nextTitle } : {}),
        ...(nextDescription !== current.description ? { description: nextDescription } : {}),
        ...(nextComment !== current.comment ? { comment: nextComment } : {}),
      }
    },

    submit: (input) => {
      const task = getTask()
      if (!task) return { ok: false, error: 'No task to submit.' }
      if (task.status === 'submitted') {
        return {
          ok: true,
          status: task.status,
          progress: progressOf(task),
          ...(task.submittedAt ? { submittedAt: task.submittedAt } : {}),
          ...(task.forced ? { forced: true } : {}),
        }
      }
      const pendingTodos = task.todos.filter((todo) => !todo.flag)
      /*
       * Delivery-round ergonomics: the final "Close and deliver" todo cannot honestly be checked
       * before the delivery is sent, yet task.submit must run first — without this allowance every
       * delivery costs an extra forced round. Auto-close only a single remaining trailing todo
       * whose title clearly names the final delivery/report step; all other pending items still
       * block submit. The auto-close is recorded in the todo comment and receipt.
       */
      const finalDeliveryPattern =
        /(?:deliver|report|host\.send|close\s*(?:and|&)?\s*(?:deliver|send|report)|wrap\s*up.*(?:deliver|send|report)|final\s+(?:report|delivery))/i
      const soleTrailingDelivery =
        pendingTodos.length === 1 &&
        pendingTodos[0]!.index === task.todos.length - 1 &&
        finalDeliveryPattern.test(pendingTodos[0]!.title)
      const pending = soleTrailingDelivery ? [] : pendingTodos.map((todo) => todo.index)
      if (pending.length && input?.force !== true) {
        return {
          ok: false,
          error: pending.length + ' todo(s) are not complete; finish them, or call task.submit({ force: true }) to force submit.',
          progress: progressOf(task),
          pending,
        }
      }
      const autoCompleted = soleTrailingDelivery ? [pendingTodos[0]!.index] : []
      const todos = soleTrailingDelivery
        ? task.todos.map((todo) =>
            todo.index === pendingTodos[0]!.index
              ? {
                  ...todo,
                  flag: true,
                  comment: (todo.comment ? todo.comment + ' ' : '') + '[auto-closed by submit: final delivery]',
                }
              : todo,
          )
        : task.todos
      const next: WorkTask = {
        ...task,
        todos,
        status: 'submitted',
        submittedAt: Date.now(),
        ...(pending.length ? { forced: true } : {}),
      }
      setTask(next)
      return {
        ok: true,
        status: next.status,
        submittedAt: next.submittedAt,
        progress: progressOf(next),
        ...(autoCompleted.length ? { autoCompleted } : {}),
        ...(pending.length ? { forced: true, pending } : {}),
      }
    },
  }
}

/**
 * Close an open task outside task.submit (delivery already counts as the task's close).
 * Remaining todos are marked done with an explicit auto-close comment (so task.list never shows
 * a submitted task with unchecked items), and `forced: true` records that some were auto-closed.
 */
export function autoSubmitTask(task: WorkTask | undefined, at = Date.now()): WorkTask | null {
  if (!task || task.status !== 'open') return null
  const pending = task.todos.filter((todo) => !todo.flag).length
  const todos = pending
    ? task.todos.map((todo) =>
        todo.flag
          ? todo
          : {
              ...todo,
              flag: true,
              comment: (todo.comment ? todo.comment + ' ' : '') + '[auto-closed on delivery]',
            },
      )
    : task.todos
  return {
    ...task,
    todos,
    status: 'submitted',
    submittedAt: at,
    ...(pending ? { forced: true } : {}),
  }
}

/** Snapshot of the list attached to the user message on workflow-task dispatch (the model sees it on the first hop, no guess-then-list needed). */
export function taskBriefOf(task: WorkTask): string {
  const lines = [
    '[Current task] ' + task.title + (task.description ? ': ' + task.description : ''),
    ...task.todos.map((todo) => '#' + todo.index + (todo.flag ? ' [x] ' : ' [ ] ') + todo.title),
    'Call api.task.submit() after all todos are complete.',
  ]
  return lines.join('\n')
}

/** Reminder body used for forced wake-up. */
export function taskWakeReminder(task: WorkTask, attempt: number, max: number): string {
  const pending = task.todos.filter((todo) => !todo.flag)
  return [
    '[System reminder] Task "' + task.title + '" is not submitted yet (forced wake-up ' + attempt + '/' + max + ').',
    pending.length
      ? 'Incomplete todos: ' + pending.map((todo) => '#' + todo.index + ' ' + todo.title).join('; ')
      : 'All todos are complete; call api.task.submit() now.',
    'This is an automatic completion reminder, not a reply to your last question; if you were waiting for the role to answer an alignment question, check whether a newer reply exists in the conversation, otherwise continue or report the blocker in delivery and submit when done.',
    'A task.update receipt is authoritative; call api.task.list() only if you need the full current state.',
  ].join('\n')
}

export type TaskStatus = WorkTaskStatus

export type TaskWakeDecision = 'none' | 'wait-role' | 'wake' | 'exhausted'

/** Decide whether a finished turn should force-wake for its open task. Waiting on a role
 * discuss/handoff reply pauses forced waking so turns are not burned before the answer arrives. */
export function decideTaskWake(opts: {
  task?: WorkTask
  awaitingRoleReply?: boolean
  stopRequested?: boolean
  hostAborted?: boolean
  status: string
  maxWake: number
}): TaskWakeDecision {
  if (opts.task?.status !== 'open') return 'none'
  if (opts.awaitingRoleReply) return 'wait-role'
  if (opts.stopRequested || opts.hostAborted) return 'none'
  if (opts.status !== 'complete' && opts.status !== 'incomplete') return 'none'
  return opts.task.forceWakes < opts.maxWake ? 'wake' : 'exhausted'
}

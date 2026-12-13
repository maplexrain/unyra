/**
 * 工作流（workflow）的纯数据定义。
 *
 * 与旧 `learn/workflows` 的 instruction 工作流不同：新工作流不是一段提示词，
 * 也不进任何系统提示词，而是「参数声明 + todo 模板」。role 只能看，不能执行；
 * role 通过 `work.send({ workflow })` 把一条工作流派给 work，work 侧再用参数
 * 把模板拼成具体 todo，形成 task。
 */
export interface WorkflowParam {
  name: string
  description: string
  /**
   * 可选默认值：role 没传这个参数时用它补齐。
   * 有默认值的参数不阻塞派单；没有默认值的仍然必须给全。
   */
  default?: string | number | null
  /**
   * 可省略参数：没默认值、role 也没传时落 `null`，而不是把一句中文说明塞进 params。
   * 缺省值必须是真值；「未指定」的语义放 description，不要伪装成参数值。
   */
  optional?: boolean
}

export interface WorkflowDefinition {
  /** agent 内唯一 */
  id: string
  name: string
  description: string
  /** 形式参数声明：调用时必须逐个给全 */
  params: WorkflowParam[]
  /** todo 项模板；用 `{{param}}` 引用参数 */
  todoList: string[]
}

export type WorkflowParams = Record<string, string | number | null>
export type WorkflowParamSource = 'explicit' | 'default'

/** role 层的只读工作流面（workflow.list / workflow.get）。 */
export interface WorkflowReadOps {
  list(): WorkflowDefinition[]
  get(id: string): WorkflowDefinition | null
}

const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/
const PARAM_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/

/** 载入 / UI 录入时的形状归一化：认不出的一条整体丢弃，避免半截数据进注册表。 */
export function normalizeWorkflowDefinition(raw: unknown): WorkflowDefinition | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Partial<WorkflowDefinition>
  const id = typeof r.id === 'string' ? r.id.trim() : ''
  const name = typeof r.name === 'string' ? r.name.trim() : ''
  if (!ID_PATTERN.test(id) || !name) return null
  const description = typeof r.description === 'string' ? r.description.trim() : ''
  const params: WorkflowParam[] = []
  if (Array.isArray(r.params)) {
    for (const item of r.params) {
      if (!item || typeof item !== 'object') continue
      const p = item as Partial<WorkflowParam>
      const pname = typeof p.name === 'string' ? p.name.trim() : ''
      if (!PARAM_PATTERN.test(pname) || params.some((x) => x.name === pname)) continue
      const rawDefault = p.default
      const fallback =
        typeof rawDefault === 'string'
          ? rawDefault.trim()
          : typeof rawDefault === 'number' && Number.isFinite(rawDefault)
            ? rawDefault
            : rawDefault === null
              ? null
              : undefined
      const optional = p.optional === true
      params.push({
        name: pname,
        description: typeof p.description === 'string' ? p.description.trim() : '',
        ...(fallback !== undefined ? { default: fallback } : {}),
        ...(optional ? { optional: true } : {}),
      })
    }
  }
  const todoList = Array.isArray(r.todoList)
    ? r.todoList.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean)
    : []
  if (!todoList.length) return null
  return { id, name, description, params, todoList }
}

export function normalizeWorkflowDefinitions(raw: unknown): WorkflowDefinition[] {
  if (!Array.isArray(raw)) return []
  const out: WorkflowDefinition[] = []
  for (const item of raw) {
    const def = normalizeWorkflowDefinition(item)
    if (def && !out.some((x) => x.id === def.id)) out.push(def)
  }
  return out
}

/**
 * 把模板拼成具体 todo 文本。占位符语法固定为 `{{name}}`；缺参数直接失败，
 * 不把 `{{name}}` 原样留在 task 里让模型猜。
 */
export function renderWorkflowTemplate(
  template: string,
  params: WorkflowParams,
): { ok: true; text: string } | { ok: false; error: string } {
  const missing = new Set<string>()
  const text = template.replace(/\{\{([a-zA-Z_][a-zA-Z0-9_]*)\}\}/g, (_m, key: string) => {
    const value = params[key]
    if (value === undefined || (typeof value === 'string' && value.trim() === '')) {
      missing.add(key)
      return ''
    }
    return value === null ? 'null' : String(value)
  })
  if (missing.size) return { ok: false, error: '工作流缺少参数：' + [...missing].join('、') }
  return { ok: true, text: text.trim() }
}

/** 校验调用参数：有默认值的缺失项自动补齐；既没传也没默认值的才报错。 */
export function normalizeWorkflowParams(
  def: WorkflowDefinition,
  raw: WorkflowParams | undefined,
): { ok: true; params: WorkflowParams } | { ok: false; error: string } {
  const params: WorkflowParams = {}
  for (const param of def.params) {
    const given = raw?.[param.name]
    const hasGiven = given !== undefined && given !== null && String(given).trim() !== ''
    const value = hasGiven ? given : param.default
    if (value === undefined || value === null || String(value).trim() === '') {
      if (param.optional) {
        params[param.name] = null
        continue
      }
      return { ok: false, error: '工作流「' + def.name + '」缺少参数：' + param.name }
    }
    params[param.name] = value
  }
  return { ok: true, params }
}

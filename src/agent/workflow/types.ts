/**
 * Pure data definition of a workflow.
 *
 * Unlike the old `learn/workflows` instruction workflow: a new workflow is not a prompt segment
 * and does not enter any system prompt; it is "parameter declaration + todo template". The
 * role can only view it, not execute it; the role dispatches a workflow to work via
 * `work.send({ workflow })`, and the work side then assembles the template into a concrete
 * todo with parameters, forming a task.
 */
export interface WorkflowParam {
  name: string
  description: string
  /**
   * Optional default value: used to fill in this parameter when the role does not pass it.
   * A parameter with a default does not block dispatch; one without a default still must be
   * supplied in full.
   */
  default?: string | number | null
  /**
   * Optional parameter: when there is no default and the role passes nothing, it falls to `null`,
   * rather than stuffing a Chinese explanation into params.
   * The default value must be a real value; the "unspecified" semantic goes in description, do
   * not disguise it as a parameter value.
   */
  optional?: boolean
}

export interface WorkflowDefinition {
  /** Unique within the agent */
  id: string
  name: string
  description: string
  /** Formal parameter declaration: must be supplied one by one on call */
  params: WorkflowParam[]
  /** Todo item template; references parameters with `{{param}}` */
  todoList: string[]
}

export type WorkflowParams = Record<string, string | number | null>
export type WorkflowParamSource = 'explicit' | 'default'

/** Role-layer read-only workflow surface (workflow.list / workflow.get). */
export interface WorkflowReadOps {
  list(): WorkflowDefinition[]
  get(id: string): WorkflowDefinition | null
}

const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/
const PARAM_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/

/** Shape normalization on load / UI entry: an unrecognized entry is dropped wholesale, avoiding half data entering the registry. */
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
 * Assemble the template into concrete todo text. The placeholder syntax is fixed as `{{name}}`;
 * a missing parameter fails outright, leaving no `{{name}}` in the task for the model to guess
 * at.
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

/** Validate call parameters: a missing item with a default is filled in automatically; only one with neither an argument nor a default errors out. */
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

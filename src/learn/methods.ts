import { compileBody } from '../agent/tools'
import type { LearnStore, MethodEntry, MethodStore } from './types'

/**
 * Pure logic and executor for goal-level persistence functions (method.*).
 *
 * It solves "reuse": a button in a superdoc calls api.method.call('function name',
 * args); the host compiles that persisted function source, injects the whole sandbox
 * api to run it, and sends the result back to the document. The function body can still
 * await api.files.read(...), so a job like "count how many periods a document has" is
 * written once and callable from any superdoc.
 *
 * Storage mirrors working memory: archived by goal, landing in the goal directory's
 * method.json. name is the identity (unique within a goal; create with the same name
 * **overwrites** — that is exactly the "update a function" semantics).
 */

/** Name cap: enough for "count periods", and prevents accidentally pasting whole code into the name */
export const METHOD_NAME_MAX = 64
/** Per-function-body cap: a face-level cap of the same order as execute's body */
export const METHOD_CODE_MAX = 60_000

const methodsOf = (store: LearnStore, goalId: string): MethodEntry[] => store.methods?.[goalId] ?? []

/** Find a function (case-insensitive; same reason as learn/notes: callers drift on case when copying) */
export function findMethod(store: LearnStore, goalId: string, name: string): MethodEntry | null {
  const key = (name ?? '').trim().toLowerCase()
  if (!key) return null
  return methodsOf(store, goalId).find((m) => m.name.toLowerCase() === key) ?? null
}

/** List (for method.list): names, size, and update time only, not the code itself */
export function listMethods(store: LearnStore, goalId: string): Array<{ name: string; chars: number; updatedAt: number }> {
  return methodsOf(store, goalId).map((m) => ({ name: m.name, chars: m.code.length, updatedAt: m.updatedAt }))
}

/** Read the parameter table and "how to call" from the function source — omitting api must be stated firmly by the receipt, not guessed by the model. */
export function methodSignature(
  name: string,
  code: string,
): { parameters: string[]; callWith: string; apiInjected: boolean } {
  const compiled = compileBody(code)
  const src = compiled.ok ? compiled.body : code
  const head = src.match(/^\s*(?:async\s*)?(?:function\s*[A-Za-z_$][\w$]*\s*)?\(([\s\S]*?)\)\s*(?:=>|\{)/)
  const single = head ? null : src.match(/^\s*(?:async\s*)?([A-Za-z_$][\w$]*)\s*=>/)
  const raw = head ? head[1] : single ? single[1] : ''
  const parameters = raw
    .split(',')
    .map((part) => part.replace(/=.*$/s, '').replace(/:.*$/s, '').trim())
    .filter(Boolean)
  const apiInjected = parameters[0] === 'api'
  const callArgs = apiInjected ? parameters.slice(1) : parameters
  return {
    parameters,
    apiInjected,
    callWith: 'method.call(' + JSON.stringify(name) + (callArgs.length ? ', ' + callArgs.join(', ') : '') + ')',
  }
}

/** Create / overwrite: return the new store and final name; on validation failure, return an error with reason */
export function upsertMethod(
  store: LearnStore,
  goalId: string,
  input: { name?: unknown; code?: unknown },
  at: number,
): { ok: true; store: LearnStore; name: string; updated: boolean } | { ok: false; error: string } {
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  const code = typeof input.code === 'string' ? input.code.trim() : ''
  if (!name) return { ok: false, error: 'method.create needs a name (the function name used to call it)' }
  if (name.length > METHOD_NAME_MAX) return { ok: false, error: `Function name must be at most ${METHOD_NAME_MAX} chars (got ${name.length})` }
  if (!code) return { ok: false, error: 'method.create needs code (anonymous function source, e.g. "((api, path) => { ... })")' }
  if (code.length > METHOD_CODE_MAX) return { ok: false, error: `Function body must be at most ${METHOD_CODE_MAX} chars (got ${code.length}); split it into smaller functions` }
  // Syntax is checked at creation time: persisting a function that cannot compile only blows up when the superdoc button is clicked, and nobody would think it starts here
  const compiled = compileBody(code)
  if (!compiled.ok) return { ok: false, error: 'code failed to compile: ' + compiled.content }
  const list = methodsOf(store, goalId)
  const existing = list.find((m) => m.name.toLowerCase() === name.toLowerCase())
  const entry: MethodEntry = existing
    ? { ...existing, code, updatedAt: at }
    : { name, code, createdAt: at, updatedAt: at }
  const next: MethodStore = {
    ...(store.methods ?? {}),
    [goalId]: existing ? list.map((m) => (m === existing ? entry : m)) : [...list, entry],
  }
  return { ok: true, store: { ...store, methods: next }, name: existing ? existing.name : name, updated: !!existing }
}

/** Delete a function; return the store as-is if absent */
export function removeMethod(store: LearnStore, goalId: string, name: string): LearnStore {
  const key = (name ?? '').trim().toLowerCase()
  const list = methodsOf(store, goalId)
  if (!key || !list.some((m) => m.name.toLowerCase() === key)) return store
  return {
    ...store,
    methods: { ...(store.methods ?? {}), [goalId]: list.filter((m) => m.name.toLowerCase() !== key) },
  }
}

/**
 * Execute a function: compile (upsert already guaranteed it compiles; one more fallback
 * here), inject api, pass args.
 *
 * api comes from the caller (in an agent run it is the freshly built one from buildApi;
 * the superdoc bridge is the resident one from buildStandaloneApi — both fetch the
 * latest store through createAgentOps). The result must be structured-cloneable
 * (postMessage needs it); a return value carrying a function is replaced by an
 * explanation line.
 */
export async function runMethodEntry(
  entry: Pick<MethodEntry, 'name' | 'code'>,
  api: Record<string, unknown>,
  args: unknown[],
): Promise<unknown> {
  const compiled = compileBody(entry.code)
  if (!compiled.ok) throw new Error('The code for "' + entry.name + '" failed to compile: ' + compiled.content)
  const fn = new Function('api', 'return (' + compiled.body + ')')() as
    | ((...a: unknown[]) => unknown)
    | null
  if (typeof fn !== 'function') throw new Error('"' + entry.name + '" is not a function source')
  const value = await fn(api, ...args)
  try {
    structuredClone(value)
    return value
  } catch {
    if (typeof value === 'function') return '[Function] ' + String(value).slice(0, 200)
    if (value && typeof value === 'object') {
      return '[Return value contains a non-cloneable member (function / Promise / node object): method returns plain data only; return a uuid for nodes]'
    }
    return String(value)
  }
}

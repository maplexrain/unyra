/**
 * Execute API module registry.
 *
 * Built-in business modules are registered by default. Additional API packs can either call
 * registerExecuteApiModule(module) (process-wide) or pass modules through
 * SandboxOptions.apiModules (per session). Module docs are merged into the API catalog so
 * validation, __help and prompt docs keep working without touching the kernel.
 */
import { registerApiGroups } from '../sandbox/apiRegistry'
import type { ExecuteApiModule, ExecuteApiSessionContext } from '../sandbox/core/contract'
import { builtinExecuteApiModules } from './modules'

const registeredModules: ExecuteApiModule[] = []
const docsRegistered = new WeakSet<object>()

function registerModuleDocs(module: ExecuteApiModule): void {
  if (!module.docs?.length) return
  if (docsRegistered.has(module)) return
  docsRegistered.add(module)
  registerApiGroups(module.docs)
}

/** Register an external execute API business module process-wide. */
export function registerExecuteApiModule(module: ExecuteApiModule): void {
  if (!module || typeof module.id !== 'string' || !module.id.trim()) {
    throw new Error('registerExecuteApiModule requires a module with a non-empty id')
  }
  registerModuleDocs(module)
  const existing = registeredModules.findIndex((m) => m.id === module.id)
  if (existing >= 0) registeredModules[existing] = module
  else registeredModules.push(module)
}

/** Whether a module is mountable for a conversation context. Unset context = legacy unrestricted. */
export function moduleAvailableInContext(
  module: ExecuteApiModule,
  context: ExecuteApiSessionContext | undefined,
): boolean {
  if (!module.requires || !context) return true
  if (module.requires === 'goal') return Boolean(context.goalId)
  if (module.requires === 'group') return Boolean(context.groupId)
  return true
}

/**
 * Resolve built-ins + process-wide modules + per-session extra modules (later id wins), then
 * filter by the conversation capability context when one is supplied.
 */
export function resolveExecuteApiModules(
  extra?: readonly ExecuteApiModule[],
  context?: ExecuteApiSessionContext,
): ExecuteApiModule[] {
  const all = [...builtinExecuteApiModules, ...registeredModules, ...(extra ?? [])]
  for (const module of all) registerModuleDocs(module)
  const byId = new Map<string, ExecuteApiModule>()
  for (const module of all) byId.set(module.id, module)
  return [...byId.values()].filter((module) => moduleAvailableInContext(module, context))
}

/** Test/reset hook: clear process-wide extension modules (built-ins stay). */
export function clearRegisteredExecuteApiModules(): void {
  registeredModules.length = 0
}

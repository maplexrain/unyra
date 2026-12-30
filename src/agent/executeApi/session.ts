/**
 * Default session assembly for the legacy SandboxOptions host contract.
 * A future external execute API host can also call createExecuteApiSession directly with its own
 * modules/services/catalog without going through SandboxOptions.
 */
import { defaultExecuteApiCatalog } from '../sandbox/apiRegistry'
import type {
  ApiLayer,
  ApiServiceProvider,
  ExecuteApiCatalog,
  ExecuteApiModule,
  ExecuteApiSession,
  ExecuteApiSessionContext,
} from '../sandbox/core/contract'
import type { SandboxOptions } from '../sandbox/types'
import { resolveExecuteApiModules } from './registry'
import { createSandboxServices } from './services'

export interface ExecuteApiSessionInput {
  modules: readonly ExecuteApiModule[]
  services: ApiServiceProvider
  catalog?: ExecuteApiCatalog
  layer?: ApiLayer
  signal?: AbortSignal
  foreground?: boolean
  apiAllow?: readonly string[]
  context?: ExecuteApiSessionContext
}

export function createExecuteApiSession(input: ExecuteApiSessionInput): ExecuteApiSession {
  return {
    modules: input.modules,
    services: input.services,
    catalog: input.catalog ?? defaultExecuteApiCatalog,
    layer: input.layer,
    signal: input.signal,
    foreground: input.foreground,
    apiAllow: input.apiAllow,
    ...(input.context ? { context: input.context } : {}),
  }
}

export function createDefaultExecuteApiSession(opts: SandboxOptions): ExecuteApiSession {
  // Legacy callers (no capabilityContext) keep the full module set. New conversation-scoped
  // hosts pass an explicit context; modules tagged 'goal' / 'group' are then mounted only when
  // that facet is actually bound to the conversation.
  const context = opts.capabilityContext
  return createExecuteApiSession({
    modules: resolveExecuteApiModules(opts.apiModules, context),
    services: createSandboxServices(opts),
    catalog: defaultExecuteApiCatalog,
    signal: opts.signal,
    foreground: opts.foreground,
    apiAllow: opts.apiAllow,
    ...(context ? { context } : {}),
  })
}

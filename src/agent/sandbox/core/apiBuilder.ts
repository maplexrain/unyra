/**
 * Generic execute API assembler. It knows only the module contract: installed modules mount
 * methods into an api object, may publish resources, and may contribute optional hooks. No
 * concrete API group is imported here.
 */
import type { AgentToolResult } from '../../types'
import { visibleGroupKeys } from '../apiNames'
import type { SandboxCall } from '../types/core'
import type {
  ApiCallInterceptor,
  ApiModuleContext,
  ExecuteApiModule,
  ExecuteApiRuntime,
  ExecuteApiSession,
  ExecuteApiToolPresentation,
} from './contract'
import { wrapApiWithCatalog } from './wrap'

export interface BuiltExecuteApi {
  api: Record<string, unknown>
  resources: Map<string, unknown>
  interceptors: ApiCallInterceptor[]
  restrictForeground: (name: string) => AgentToolResult | null
  foldResult: (value: unknown) => unknown
  toolPresentation: (options: { apiBrief?: string }) => ExecuteApiToolPresentation | undefined
  dispose: () => void
}

export function buildExecuteApi(session: ExecuteApiSession, log: SandboxCall[] = []): BuiltExecuteApi {
  const api: Record<string, unknown> = {}
  const resources = new Map<string, unknown>()
  const runtime: ExecuteApiRuntime = {
    layer: session.layer,
    signal: session.signal,
    catalog: session.catalog,
    services: session.services,
    foreground: session.foreground,
    ...(session.context ? { context: session.context } : {}),
  }

  const context: ApiModuleContext = {
    api,
    log,
    runtime,
    service: <T = unknown>(key: string): T | undefined => session.services.get<T>(key),
    requireService: <T = unknown>(key: string): T => session.services.require<T>(key),
    provide: (key, value) => {
      resources.set(key, value)
    },
    wrap: (name, fn) => wrapApiWithCatalog(api, name, fn, log, session.catalog),
  }

  for (const module of session.modules) {
    module.install(context)
  }

  // Universal self-description: help/__help are kernel-level, not owned by any business module.
  // If a custom catalog does not document "help", skip mounting it rather than failing the run.
  if (session.catalog.apiDocOf('help')) {
    wrapApiWithCatalog(
      api,
      'help',
      () => ({ ok: true, help: session.catalog.renderRootHelp(visibleGroupKeys(api, session.apiAllow)) }),
      log,
      session.catalog,
    )
  }
  ;(api as unknown as { __help: () => string }).__help = () =>
    session.catalog.renderRootHelp(visibleGroupKeys(api, session.apiAllow))

  const interceptors: ApiCallInterceptor[] = []
  for (const module of session.modules) {
    const interceptor = module.createInterceptor?.(runtime)
    if (interceptor) interceptors.push(interceptor)
  }

  const restrictForeground = (name: string): AgentToolResult | null => {
    for (const module of session.modules) {
      const restricted = module.restrictForeground?.(name, runtime)
      if (restricted) return restricted
    }
    return null
  }

  const foldResult = (value: unknown): unknown => {
    let current = value
    for (const module of session.modules) {
      if (module.foldResult && current !== undefined) current = module.foldResult(current)
    }
    return current
  }

  const toolPresentation = (options: { apiBrief?: string }): ExecuteApiToolPresentation | undefined => {
    // Later modules override earlier ones: an external pack appended to a session can replace
    // the built-in learning policy without editing module order elsewhere.
    for (let i = session.modules.length - 1; i >= 0; i--) {
      const presentation = session.modules[i].toolPresentation?.({
        ...options,
        ...(session.context ? { context: session.context } : {}),
      })
      if (presentation) return presentation
    }
    return undefined
  }

  const dispose = () => {
    for (const interceptor of interceptors) interceptor.dispose?.()
  }

  return {
    api,
    resources,
    interceptors,
    restrictForeground,
    foldResult,
    toolPresentation,
    dispose,
  }
}

export type { ExecuteApiModule }

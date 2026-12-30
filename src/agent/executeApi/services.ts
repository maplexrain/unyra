/**
 * Host-side service adapter for the execute API business layer.
 *
 * Business modules receive one uniform ApiServiceProvider; legacy SandboxOptions fields are
 * mapped to named services for compatibility, and `opts.services` lets new/external API packs
 * inject their own services without changing the kernel or this adapter's option type.
 */
import { defaultExecuteApiCatalog } from '../sandbox/apiRegistry'
import type { ApiModuleContext, ApiServiceProvider, ExecuteApiRuntime } from '../sandbox/core/contract'
import { wrapApiWithCatalog } from '../sandbox/core/wrap'
import type { SandboxCall } from '../sandbox/types/core'
import type { SandboxOptions } from '../sandbox/types'

const LEGACY_SERVICE_KEYS = [
  'nodeId',
  'resolveNode',
  'resolveDoc',
  'nodes',
  'docPath',
  'fileSync',
  'relay',
  'exam',
  'memory',
  'schedule',
  'methods',
  'workflows',
  'task',
  'userInfo',
  'web',
  'see',
  'compact',
  'delivery',
  'wait',
  'ask',
  'tiktok',
  'ui',
  'browser',
  'paths',
  'mcp',
  'agent',
  'work',
  'chat',
  'host',
  'setting',
  'agentSchedule',
] as const

export class MapApiServices implements ApiServiceProvider {
  private readonly values = new Map<string, unknown>()

  constructor(entries?: Iterable<readonly [string, unknown]>) {
    if (entries) {
      for (const [key, value] of entries) {
        if (value !== undefined) this.values.set(key, value)
      }
    }
  }

  set(key: string, value: unknown): void {
    if (value === undefined) this.values.delete(key)
    else this.values.set(key, value)
  }

  get<T = unknown>(key: string): T | undefined {
    return this.values.get(key) as T | undefined
  }

  has(key: string): boolean {
    return this.values.has(key)
  }

  require<T = unknown>(key: string): T {
    if (!this.values.has(key)) {
      throw new Error('Missing execute API service: ' + key)
    }
    return this.values.get(key) as T
  }
}

export function createSandboxServices(opts: SandboxOptions): ApiServiceProvider {
  const services = new MapApiServices()
  const record = opts as unknown as Record<string, unknown>
  for (const key of LEGACY_SERVICE_KEYS) {
    const value = record[key]
    if (value !== undefined) services.set(key, value)
  }
  if (opts.services) {
    for (const [key, value] of Object.entries(opts.services)) services.set(key, value)
  }
  return services
}

/** Context used by legacy exported install*() wrappers and direct unit tests. */
export function legacyApiModuleContext(
  api: Record<string, unknown>,
  opts: SandboxOptions,
  log: SandboxCall[],
): ApiModuleContext {
  const services = createSandboxServices(opts)
  const resources = new Map<string, unknown>()
  const runtime: ExecuteApiRuntime = {
    signal: opts.signal,
    catalog: defaultExecuteApiCatalog,
    services,
    foreground: opts.foreground,
  }
  return {
    api,
    log,
    runtime,
    service: <T = unknown>(key: string): T | undefined => services.get<T>(key),
    requireService: <T = unknown>(key: string): T => services.require<T>(key),
    provide: (key, value) => {
      resources.set(key, value)
    },
    wrap: (name, fn) => wrapApiWithCatalog(api, name, fn, log, defaultExecuteApiCatalog),
  }
}

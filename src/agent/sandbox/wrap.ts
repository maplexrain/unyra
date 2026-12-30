/**
 * Compatibility / default-catalog wrapper for business modules.
 * The actual bookkeeping lives in sandbox/core/wrap.ts; modules that use the default registry
 * keep calling wrapApi(api, name, fn, log). Modules using a custom catalog can use ctx.wrap.
 */
import { defaultExecuteApiCatalog } from './apiRegistry'
import { wrapApiWithCatalog } from './core/wrap'

export { apiResultOf, clip, imagesOf } from './core/wrap'

export function wrapApi(api: Record<string, unknown>, name: string, fn: (args: unknown[]) => unknown, log: import('./types/core').SandboxCall[]) {
  wrapApiWithCatalog(api, name, fn, log, defaultExecuteApiCatalog)
}

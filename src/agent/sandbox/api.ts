/**
 * Compatibility facade for assembling the built-in execute API session from the legacy
 * SandboxOptions contract. Actual assembly lives in sandbox/core/apiBuilder.ts and the business
 * modules in executeApi/; this file contains no per-group installation list.
 */
import { buildExecuteApi } from './core/apiBuilder'
import { createDefaultExecuteApiSession } from '../executeApi/session'
import type { RelayBookVars } from '../../lib/relayStore'
import type { SandboxCall, SandboxOptions } from './types'

export { clip, imagesOf } from './core/wrap'

interface BuiltApi {
  api: Record<string, unknown>
  relay: RelayBookVars | null
}

/**
 * Assemble the api available for one orchestration.
 * All addressed by path: a resolution failure does not throw, but returns "not found + candidate
 * list" as a normal value — the model reads it and can fix it itself.
 */
export function buildApi(opts: SandboxOptions, log: SandboxCall[] = []): BuiltApi {
  const built = buildExecuteApi(createDefaultExecuteApiSession(opts), log)
  const relay = (built.resources.get('relay') as RelayBookVars | null | undefined) ?? null
  built.dispose()
  return { api: built.api, relay }
}

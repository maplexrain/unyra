/**
 * What this file owns: the construction entry for the resident api — the super-document bridge
 * repeatedly executes method functions, and rebuilding a whole set each time is pure waste,
 * so it is built once and reused afterward (see learn/useAgent).
 */
import { buildApi } from './api'
import type { SandboxOptions } from './types'

/**
 * Assemble a **resident** api (no orchestration; used for the super-document bridge to execute
 * method functions).
 *
 * Why it can be resident: every closure created by createAgentOps "fetches the latest store
 * on demand" (see the note in learn/agentOps), so the api object itself holds no snapshot —
 * built once, every later call sees the current data. The super document may be opened dozens
 * of times a day; rebuilding a whole set each time is pure waste.
 */
export function buildStandaloneApi(opts: SandboxOptions): Record<string, unknown> {
  return buildApi(opts, []).api
}

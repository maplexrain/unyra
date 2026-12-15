/**
 * agent group: read-only agent directory shared by roles.
 * Returns only id / name / bio; no write operation is exposed. This group is absent when not
 * injected.
 */
import { wrapApi } from '../wrap'
import type { SandboxCall, SandboxOptions } from '../types'

export function installAgent(
  api: Record<string, unknown>,
  opts: SandboxOptions,
  log: SandboxCall[],
): void {
  if (!opts.agent) return
  wrapApi(
    api,
    'agent.list',
    () => {
      const agents = opts.agent!.list()
      return { agents, count: agents.length }
    },
    log,
  )
}

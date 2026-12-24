/**
 * agent group: the shared agent directory plus this agent's own strategy.
 * The host injects strategy ops only for the role layer (work does not carry agent identity).
 */
import { wrapApi } from '../wrap'
import type { AgentStrategySelection } from '../../../agent/strategy'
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
  if (opts.agent.strategies) {
    wrapApi(
      api,
      'agent.strategies',
      () => {
        const view = opts.agent!.strategies!()
        return { ok: true, ...view }
      },
      log,
    )
  }
  if (opts.agent.setStrategy) {
    wrapApi(
      api,
      'agent.setStrategy',
      (args) => {
        const selection = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as AgentStrategySelection
        const description = typeof args[1] === 'string' ? args[1] : undefined
        return opts.agent!.setStrategy!(selection, description)
      },
      log,
    )
  }
}
